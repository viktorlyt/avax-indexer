import "reflect-metadata";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NestFactory } from "@nestjs/core";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "../../src/app.module";
import { parseIndexerConfig } from "../../src/config/load";
import { migrate } from "../../src/db/migrate";
import { Database } from "../../src/db/pool";
import { IndexerService } from "../../src/indexer/service";
import { setRuntime } from "../../src/runtime";
import { FakeRpc, transferLog, type FakeBlock } from "./fake-rpc";

const ADMIN = "a".repeat(32);
const CONTRACT = "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e";

function hashFor(n: number, salt = "a"): string {
  return `0x${salt}${n.toString(16).padStart(63, "0")}`.slice(0, 66);
}

function makeBlock(n: number, parent: string, salt = "a", withLog = false): FakeBlock {
  const block: FakeBlock = {
    number: n,
    hash: hashFor(n, salt),
    parentHash: parent,
    timestamp: 1_700_000_000 + n,
    logs: [],
  };
  if (withLog) {
    block.logs.push(
      transferLog({
        block,
        address: CONTRACT,
        tx: hashFor(n, "b"),
        logIndex: 0,
      }),
    );
  }
  return block;
}

async function resolveDatabaseUrl(): Promise<string> {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  throw new Error(
    "Set TEST_DATABASE_URL or DATABASE_URL to run integration tests against PostgreSQL.",
  );
}

describe("indexer integration", () => {
  let db: Database;
  let rpc: FakeRpc;
  let indexer: IndexerService;
  let app: INestApplication;
  let baseUrl: string;

  async function boot(chainId = 43114) {
    const url = await rpc.start();
    const config = parseIndexerConfig({
      pollIntervalMs: 60_000,
      maxRange: 10,
      retainedBlocks: 32,
      chains: [
        {
          name: "test-chain",
          chainId,
          rpcUrl: url,
          startBlock: 1,
          confirmations: 0,
          contracts: [{ name: "USDC", address: CONTRACT, abi: "erc20" }],
        },
      ],
    });
    indexer = new IndexerService(db, config, false);
    setRuntime({
      db,
      indexer,
      secrets: {
        adminToken: ADMIN,
        postgresPassword: "c".repeat(32),
        webhookSecret: null,
        webhooksEnabled: false,
      },
      config,
      webhooks: null,
    });
    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    const port = typeof address === "object" && address ? address.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
    return config;
  }

  async function shutdown() {
    await indexer?.stop();
    if (app) await app.close();
    await rpc?.stop();
    setRuntime(null);
  }

  beforeAll(async () => {
    db = new Database(await resolveDatabaseUrl());
    const ok = await db.ping();
    if (!ok) throw new Error("PostgreSQL is unavailable for integration tests");
    await migrate(db);
    rpc = new FakeRpc();
  });

  beforeEach(async () => {
    await shutdown();
    rpc = new FakeRpc();
    await db.pool.query(`
      TRUNCATE webhook_deliveries, webhook_outbox, audit_log, backfill_jobs,
               events, blocks, contracts, checkpoints, chains RESTART IDENTITY CASCADE
    `);
    rpc.setBlock(makeBlock(0, hashFor(0, "0"), "0"));
    rpc.setBlock(makeBlock(1, hashFor(0, "0"), "a", true));
    rpc.setBlock(makeBlock(2, hashFor(1, "a"), "a", true));
    rpc.setBlock(makeBlock(3, hashFor(2, "a"), "a"));
  });

  afterAll(async () => {
    await shutdown();
    await db.close();
  });

  it("does not insert duplicate events for the same logs", async () => {
    await boot();
    await indexer.persistConfig();
    await indexer.verifyChains();
    await indexer.pollAll();
    await indexer.pollAll();
    const count = await db.pool.query("SELECT count(*)::int AS n FROM events");
    expect(count.rows[0].n).toBe(2);
  });

  it("resumes from the checkpoint after restart", async () => {
    await boot();
    await indexer.persistConfig();
    await indexer.verifyChains();
    await indexer.pollAll();
    const first = await db.pool.query("SELECT block_number FROM checkpoints");
    expect(Number(first.rows[0].block_number)).toBe(3);

    await indexer.stop();
    await app.close();
    const config = parseIndexerConfig({
      pollIntervalMs: 60_000,
      maxRange: 10,
      chains: [
        {
          name: "test-chain",
          chainId: 43114,
          rpcUrl: rpc.url,
          startBlock: 1,
          confirmations: 0,
          contracts: [{ name: "USDC", address: CONTRACT, abi: "erc20" }],
        },
      ],
    });
    indexer = new IndexerService(db, config, false);
    rpc.setBlock(makeBlock(4, hashFor(3, "a"), "a", true));
    await indexer.pollAll();
    const events = await db.pool.query("SELECT count(*)::int AS n FROM events");
    expect(events.rows[0].n).toBe(3);
    const checkpoint = await db.pool.query("SELECT block_number FROM checkpoints");
    expect(Number(checkpoint.rows[0].block_number)).toBe(4);
  });

  it("resumes a backfill job from its cursor", async () => {
    await boot();
    await indexer.persistConfig();
    const id = await indexer.createBackfill(43114, 1, 3);
    await indexer.runBackfillJobs();
    const mid = await db.pool.query("SELECT cursor_block, status FROM backfill_jobs WHERE id = $1", [
      id,
    ]);
    expect(Number(mid.rows[0].cursor_block)).toBeGreaterThan(1);

    await indexer.stop();
    const resumed = new IndexerService(
      db,
      parseIndexerConfig({
        maxRange: 10,
        chains: [
          {
            name: "test-chain",
            chainId: 43114,
            rpcUrl: rpc.url,
            startBlock: 1,
            confirmations: 0,
            contracts: [{ name: "USDC", address: CONTRACT, abi: "erc20" }],
          },
        ],
      }),
      false,
    );
    indexer = resumed;
    for (let i = 0; i < 5; i += 1) {
      await resumed.runBackfillJobs();
    }
    const done = await db.pool.query("SELECT status FROM backfill_jobs WHERE id = $1", [id]);
    expect(done.rows[0].status).toBe("completed");
    await resumed.stop();
  });

  it("rolls back and reindexes after a changed block", async () => {
    await boot();
    await indexer.persistConfig();
    await indexer.verifyChains();
    await indexer.pollAll();

    const rewritten = makeBlock(2, hashFor(1, "a"), "c", true);
    rewritten.logs[0].transactionHash = hashFor(2, "d");
    rpc.setBlock(rewritten);
    rpc.setBlock(makeBlock(3, rewritten.hash, "c"));
    await indexer.pollAll();

    const hashes = await db.pool.query("SELECT block_hash FROM blocks WHERE block_number = 2");
    expect(hashes.rows[0].block_hash).toBe(rewritten.hash);
    const events = await db.pool.query("SELECT tx_hash FROM events WHERE block_number = 2");
    expect(events.rows[0].tx_hash).toBe(hashFor(2, "d"));
    const audit = await db.pool.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'event.rolled_back'",
    );
    expect(audit.rows[0].n).toBeGreaterThan(0);
  });

  it("rejects a chain ID mismatch", async () => {
    await boot(43113);
    await expect(indexer.verifyChains()).rejects.toThrow(/Chain ID mismatch/);
  });

  it("rejects unauthorized admin requests and serves health and events", async () => {
    await boot();
    await indexer.persistConfig();
    await indexer.verifyChains();
    await indexer.pollAll();

    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);

    const denied = await fetch(`${baseUrl}/admin/backfill`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chainId: 43114, fromBlock: 1, toBlock: 2 }),
    });
    expect(denied.status).toBe(401);

    const allowed = await fetch(`${baseUrl}/admin/backfill`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ADMIN}`,
      },
      body: JSON.stringify({ chainId: 43114, fromBlock: 1, toBlock: 2 }),
    });
    expect(allowed.status).toBe(201);

    const events = await fetch(`${baseUrl}/events?chain=test-chain&event=Transfer&limit=10`);
    expect(events.status).toBe(200);
    const body = (await events.json()) as { events: unknown[] };
    expect(body.events.length).toBeGreaterThan(0);

    const gql = await fetch(`${baseUrl}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "{ events(limit: 2) { eventName txHash } }" }),
    });
    expect(gql.status).toBe(200);

    const badLimit = await fetch(`${baseUrl}/events?limit=abc`);
    expect(badLimit.status).toBe(400);

    const badCursor = await fetch(`${baseUrl}/events?cursor=not-a-cursor`);
    expect(badCursor.status).toBe(400);

    const oversizedBlockCursor = Buffer.from("999999999999999999999999:1").toString("base64url");
    const oversizedBlock = await fetch(`${baseUrl}/events?cursor=${oversizedBlockCursor}`);
    expect(oversizedBlock.status).toBe(400);

    const oversizedIdCursor = Buffer.from("1:999999999999999999999999").toString("base64url");
    const oversizedId = await fetch(`${baseUrl}/events?cursor=${oversizedIdCursor}`);
    expect(oversizedId.status).toBe(400);

    const badId = await fetch(`${baseUrl}/admin/backfill/not-a-uuid`, {
      headers: { authorization: `Bearer ${ADMIN}` },
    });
    expect(badId.status).toBe(400);

    const oversized = await fetch(`${baseUrl}/admin/backfill`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ADMIN}`,
      },
      body: JSON.stringify({ chainId: 43114, fromBlock: 1, toBlock: 1e20 }),
    });
    expect(oversized.status).toBe(400);
  });
});
