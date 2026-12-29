import { randomUUID } from "node:crypto";
import type { Abi } from "viem";
import type { ChainConfig, IndexerConfig } from "../config/load";
import { decodeLog } from "../decode";
import type { Database } from "../db/pool";
import { RpcClient } from "../rpc/client";

type Checkpoint = { block_number: string; block_hash: string };

export class IndexerService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  readonly clients = new Map<number, RpcClient>();

  constructor(
    private readonly db: Database,
    private readonly config: IndexerConfig,
    private readonly webhooksEnabled: boolean,
  ) {
    for (const chain of config.chains) {
      this.clients.set(chain.chainId, new RpcClient(chain.rpcUrl));
    }
  }

  start(): void {
    this.stopped = false;
    const tick = async () => {
      if (this.stopped) return;
      try {
        await this.pollAll();
        await this.runBackfillJobs();
      } catch {
        console.error("Indexer poll failed");
      }
      if (!this.stopped) {
        this.timer = setTimeout(tick, this.config.pollIntervalMs);
      }
    };
    this.timer = setTimeout(tick, 10);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.running) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  async verifyChains(): Promise<void> {
    for (const chain of this.config.chains) {
      const client = this.clients.get(chain.chainId)!;
      const actual = await client.chainId();
      if (actual !== chain.chainId) {
        throw new Error(
          `Chain ID mismatch for ${chain.name}: expected ${chain.chainId}, got ${actual}`,
        );
      }
    }
  }

  async persistConfig(): Promise<void> {
    if (!(await this.db.ping())) return;
    for (const chain of this.config.chains) {
      await this.db.pool.query(
        `INSERT INTO chains (name, chain_id, rpc_url, start_block, confirmations, status)
         VALUES ($1,$2,$3,$4,$5,'running')
         ON CONFLICT (chain_id) DO UPDATE SET
           name = EXCLUDED.name,
           rpc_url = EXCLUDED.rpc_url,
           start_block = EXCLUDED.start_block,
           confirmations = EXCLUDED.confirmations,
           updated_at = now()`,
        [chain.name, chain.chainId, chain.rpcUrl, chain.startBlock, chain.confirmations],
      );
      for (const contract of chain.contracts) {
        await this.db.pool.query(
          `INSERT INTO contracts (chain_id, name, address, abi)
           VALUES ($1,$2,$3,$4::jsonb)
           ON CONFLICT (chain_id, address) DO UPDATE SET name = EXCLUDED.name, abi = EXCLUDED.abi`,
          [chain.chainId, contract.name, contract.address, JSON.stringify(contract.abi)],
        );
      }
    }
  }

  async pollAll(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      if (!(await this.db.ping())) return;
      for (const chain of this.config.chains) {
        const status = await this.db.pool.query<{ status: string }>(
          "SELECT status FROM chains WHERE chain_id = $1",
          [chain.chainId],
        );
        if (status.rows[0]?.status === "stopped") continue;
        try {
          await this.pollChain(chain);
          await this.db.pool.query(
            "UPDATE chains SET last_error = NULL, updated_at = now() WHERE chain_id = $1",
            [chain.chainId],
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "poll failed";
          console.error(`Indexer error on ${chain.name}`);
          await this.db.pool.query(
            "UPDATE chains SET last_error = $2, updated_at = now() WHERE chain_id = $1",
            [chain.chainId, message],
          );
        }
      }
    } finally {
      this.running = false;
    }
  }

  async pollChain(chain: ChainConfig): Promise<void> {
    const client = this.clients.get(chain.chainId)!;
    const latest = await client.latestBlock();
    const safeHead = latest - chain.confirmations;
    if (safeHead < chain.startBlock) return;

    const checkpoint = await this.readCheckpoint(chain.chainId);
    let next = checkpoint ? Number(checkpoint.block_number) + 1 : chain.startBlock;
    if (checkpoint) {
      const ok = await this.detectAndHandleReorg(chain, client, checkpoint);
      if (!ok) return;
      const refreshed = await this.readCheckpoint(chain.chainId);
      next = refreshed ? Number(refreshed.block_number) + 1 : chain.startBlock;
    }

    const end = Math.min(safeHead, next + this.config.maxRange * 4 - 1);
    if (next > end) return;
    await this.indexRange(chain, client, next, end, true);
  }

  async indexRange(
    chain: ChainConfig,
    client: RpcClient,
    fromBlock: number,
    toBlock: number,
    advanceCheckpoint: boolean,
  ): Promise<number> {
    let indexed = 0;
    for (let blockNumber = fromBlock; blockNumber <= toBlock; blockNumber += 1) {
      const block = await client.getBlock(blockNumber);
      if (blockNumber > chain.startBlock) {
        const previous = await this.db.pool.query<{ block_hash: string }>(
          "SELECT block_hash FROM blocks WHERE chain_id = $1 AND block_number = $2",
          [chain.chainId, blockNumber - 1],
        );
        if (previous.rows[0] && previous.rows[0].block_hash !== block.parentHash) {
          const handled = await this.rollbackFrom(chain, blockNumber - 1);
          if (!handled) return indexed;
          return indexed;
        }
      }

      const logs: { contract: (typeof chain.contracts)[number]; contractLogs: Awaited<ReturnType<RpcClient["getLogs"]>> }[] = [];
      for (const contract of chain.contracts) {
        const contractLogs = await client.getLogs(
          contract.address,
          blockNumber,
          blockNumber,
          this.config.maxRange,
        );
        logs.push({ contract, contractLogs });
      }

      await this.db.withClient(async (conn) => {
        await conn.query("BEGIN");
        try {
          await conn.query(
            `INSERT INTO blocks (chain_id, block_number, block_hash, parent_hash, timestamp)
             VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (chain_id, block_number) DO UPDATE SET
               block_hash = EXCLUDED.block_hash,
               parent_hash = EXCLUDED.parent_hash,
               timestamp = EXCLUDED.timestamp`,
            [chain.chainId, block.number, block.hash, block.parentHash, block.timestamp],
          );

          for (const { contract, contractLogs } of logs) {
            for (const log of contractLogs) {
              if (log.removed) continue;
              const decoded = decodeLog(contract.abi as Abi, log);
              if (!decoded) continue;
              const correlationId = randomUUID();
              const inserted = await conn.query<{ id: string }>(
                `INSERT INTO events (
                   chain_id, block_number, block_hash, tx_hash, log_index,
                   contract_address, event_name, args, correlation_id
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
                 ON CONFLICT (chain_id, block_hash, tx_hash, log_index) DO NOTHING
                 RETURNING id`,
                [
                  chain.chainId,
                  block.number,
                  log.blockHash,
                  log.transactionHash,
                  Number.parseInt(log.logIndex, 16),
                  contract.address,
                  decoded.eventName,
                  JSON.stringify(decoded.args),
                  correlationId,
                ],
              );
              if (inserted.rows[0]) {
                await conn.query(
                  `INSERT INTO audit_log (correlation_id, chain_id, action, details)
                   VALUES ($1,$2,'event.indexed',$3::jsonb)`,
                  [
                    correlationId,
                    chain.chainId,
                    JSON.stringify({
                      txHash: log.transactionHash,
                      logIndex: Number.parseInt(log.logIndex, 16),
                    }),
                  ],
                );
                if (this.webhooksEnabled) {
                  await conn.query(
                    `INSERT INTO webhook_outbox (id, event_id, correlation_id, payload, status)
                     VALUES ($1,$2,$3,$4::jsonb,'pending')`,
                    [
                      randomUUID(),
                      inserted.rows[0].id,
                      correlationId,
                      JSON.stringify({
                        type: "event.indexed",
                        correlationId,
                        chainId: chain.chainId,
                        eventName: decoded.eventName,
                        blockNumber: String(block.number),
                        transactionHash: log.transactionHash,
                        args: decoded.args,
                      }),
                    ],
                  );
                }
              }
            }
          }

          if (advanceCheckpoint) {
            await conn.query(
              `INSERT INTO checkpoints (chain_id, block_number, block_hash, updated_at)
               VALUES ($1,$2,$3, now())
               ON CONFLICT (chain_id) DO UPDATE SET
                 block_number = EXCLUDED.block_number,
                 block_hash = EXCLUDED.block_hash,
                 updated_at = now()`,
              [chain.chainId, block.number, block.hash],
            );
          }
          await conn.query("COMMIT");
        } catch (error) {
          await conn.query("ROLLBACK");
          throw error;
        }
      });
      indexed += 1;
    }

    await this.pruneBlocks(chain.chainId);
    return indexed;
  }

  private async readCheckpoint(chainId: number): Promise<Checkpoint | null> {
    const result = await this.db.pool.query<Checkpoint>(
      "SELECT block_number, block_hash FROM checkpoints WHERE chain_id = $1",
      [chainId],
    );
    return result.rows[0] ?? null;
  }

  private async detectAndHandleReorg(
    chain: ChainConfig,
    client: RpcClient,
    checkpoint: Checkpoint,
  ): Promise<boolean> {
    const current = await client.getBlock(Number(checkpoint.block_number));
    if (current.hash === checkpoint.block_hash) return true;
    return this.rollbackFrom(chain, Number(checkpoint.block_number));
  }

  private async rollbackFrom(chain: ChainConfig, fromBlock: number): Promise<boolean> {
    const client = this.clients.get(chain.chainId)!;
    const retainedMin = Math.max(chain.startBlock, fromBlock - this.config.retainedBlocks);
    let ancestor = fromBlock - 1;
    while (ancestor >= retainedMin) {
      const stored = await this.db.pool.query<{ block_hash: string }>(
        "SELECT block_hash FROM blocks WHERE chain_id = $1 AND block_number = $2",
        [chain.chainId, ancestor],
      );
      if (!stored.rows[0]) {
        ancestor -= 1;
        continue;
      }
      try {
        const live = await client.getBlock(ancestor);
        if (live.hash === stored.rows[0].block_hash) break;
      } catch {
        // Keep walking back if the live block cannot be read.
      }
      ancestor -= 1;
    }

    if (ancestor < retainedMin) {
      await this.db.pool.query(
        "UPDATE chains SET status = 'stopped', last_error = $2, updated_at = now() WHERE chain_id = $1",
        [chain.chainId, "Reorg deeper than retained window"],
      );
      await this.db.pool.query(
        `INSERT INTO audit_log (chain_id, action, details)
         VALUES ($1,'chain.stopped',$2::jsonb)`,
        [chain.chainId, JSON.stringify({ reason: "reorg deeper than retained window" })],
      );
      console.error(`Stopped ${chain.name}: reorg deeper than retained window`);
      return false;
    }

    await this.db.withClient(async (conn) => {
      await conn.query("BEGIN");
      try {
        const affected = await conn.query<{ id: string; correlation_id: string }>(
          "SELECT id, correlation_id FROM events WHERE chain_id = $1 AND block_number > $2",
          [chain.chainId, ancestor],
        );
        await conn.query(
          `UPDATE webhook_outbox SET status = 'cancelled'
           WHERE status = 'pending' AND event_id IN (
             SELECT id FROM events WHERE chain_id = $1 AND block_number > $2
           )`,
          [chain.chainId, ancestor],
        );
        await conn.query("DELETE FROM events WHERE chain_id = $1 AND block_number > $2", [
          chain.chainId,
          ancestor,
        ]);
        await conn.query("DELETE FROM blocks WHERE chain_id = $1 AND block_number > $2", [
          chain.chainId,
          ancestor,
        ]);
        if (ancestor >= chain.startBlock) {
          const ancestorBlock = await conn.query<{ block_hash: string }>(
            "SELECT block_hash FROM blocks WHERE chain_id = $1 AND block_number = $2",
            [chain.chainId, ancestor],
          );
          if (ancestorBlock.rows[0]) {
            await conn.query(
              `INSERT INTO checkpoints (chain_id, block_number, block_hash, updated_at)
               VALUES ($1,$2,$3, now())
               ON CONFLICT (chain_id) DO UPDATE SET
                 block_number = EXCLUDED.block_number,
                 block_hash = EXCLUDED.block_hash,
                 updated_at = now()`,
              [chain.chainId, ancestor, ancestorBlock.rows[0].block_hash],
            );
          } else {
            await conn.query("DELETE FROM checkpoints WHERE chain_id = $1", [chain.chainId]);
          }
        } else {
          await conn.query("DELETE FROM checkpoints WHERE chain_id = $1", [chain.chainId]);
        }
        for (const row of affected.rows) {
          await conn.query(
            `INSERT INTO audit_log (correlation_id, chain_id, action, details)
             VALUES ($1,$2,'event.rolled_back',$3::jsonb)`,
            [row.correlation_id, chain.chainId, JSON.stringify({ fromBlock })],
          );
        }
        await conn.query(
          `INSERT INTO audit_log (chain_id, action, details)
           VALUES ($1,'reorg.reindex',$2::jsonb)`,
          [chain.chainId, JSON.stringify({ ancestor })],
        );
        await conn.query("COMMIT");
      } catch (error) {
        await conn.query("ROLLBACK");
        throw error;
      }
    });
    return true;
  }

  private async pruneBlocks(chainId: number): Promise<void> {
    const checkpoint = await this.readCheckpoint(chainId);
    if (!checkpoint) return;
    const minKeep = Number(checkpoint.block_number) - this.config.retainedBlocks;
    if (minKeep <= 0) return;
    await this.db.pool.query("DELETE FROM blocks WHERE chain_id = $1 AND block_number < $2", [
      chainId,
      minKeep,
    ]);
  }

  async createBackfill(chainId: number, fromBlock: number, toBlock: number): Promise<string> {
    const id = randomUUID();
    await this.db.pool.query(
      `INSERT INTO backfill_jobs (id, chain_id, from_block, to_block, cursor_block, status)
       VALUES ($1,$2,$3,$4,$3,'pending')`,
      [id, chainId, fromBlock, toBlock],
    );
    return id;
  }

  async runBackfillJobs(): Promise<void> {
    if (!(await this.db.ping())) return;
    const jobs = await this.db.pool.query<{
      id: string;
      chain_id: string;
      from_block: string;
      to_block: string;
      cursor_block: string;
    }>(
      `SELECT id, chain_id, from_block, to_block, cursor_block
       FROM backfill_jobs WHERE status IN ('pending','running')
       ORDER BY created_at ASC LIMIT 3`,
    );
    for (const job of jobs.rows) {
      const chain = this.config.chains.find((item) => item.chainId === Number(job.chain_id));
      if (!chain) continue;
      const client = this.clients.get(chain.chainId)!;
      const cursor = Number(job.cursor_block);
      const toBlock = Number(job.to_block);
      if (cursor > toBlock) {
        await this.db.pool.query(
          "UPDATE backfill_jobs SET status = 'completed', updated_at = now() WHERE id = $1",
          [job.id],
        );
        continue;
      }
      const end = Math.min(toBlock, cursor + this.config.maxRange - 1);
      await this.db.pool.query(
        "UPDATE backfill_jobs SET status = 'running', updated_at = now() WHERE id = $1",
        [job.id],
      );
      try {
        await this.indexRange(chain, client, cursor, end, false);
        const nextCursor = end + 1;
        const done = nextCursor > toBlock;
        await this.db.pool.query(
          `UPDATE backfill_jobs
           SET cursor_block = $2, status = $3, updated_at = now()
           WHERE id = $1`,
          [job.id, nextCursor, done ? "completed" : "running"],
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "backfill failed";
        await this.db.pool.query(
          "UPDATE backfill_jobs SET last_error = $2, updated_at = now() WHERE id = $1",
          [job.id, message],
        );
      }
    }
  }
}
