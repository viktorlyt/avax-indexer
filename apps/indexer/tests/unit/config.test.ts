import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseIndexerConfig, resolveIndexerConfigPath } from "../../src/config/load";
import { assertSecret, loadSecrets } from "../../src/config/secrets";
import { chunkBlockRange } from "../../src/chunk";
import { decodeLog } from "../../src/decode";
import { ERC20_ABI } from "../../src/erc20";

describe("config and secrets", () => {
  it("rejects invalid indexer config", () => {
    expect(() => parseIndexerConfig({ chains: [] })).toThrow();
    expect(() =>
      parseIndexerConfig({
        chains: [
          {
            name: "bad",
            chainId: 43114,
            rpcUrl: "not-a-url",
            startBlock: 0,
            contracts: [],
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects placeholder and short secrets without printing values", () => {
    expect(() => assertSecret("ADMIN_TOKEN", "short")).toThrow(/ADMIN_TOKEN/);
    expect(() => assertSecret("ADMIN_TOKEN", "replace-with-openssl-rand-hex-32xxxx")).toThrow(
      /placeholder/,
    );
    expect(() =>
      loadSecrets({
        ADMIN_TOKEN: "a".repeat(32),
        POSTGRES_PASSWORD: "b".repeat(32),
        WEBHOOK_URL: "http://127.0.0.1:3999",
        WEBHOOK_SECRET: "a".repeat(32),
      }),
    ).toThrow(/must differ/);
  });

  it("resolves a repo-root INDEXER_CONFIG when the process cwd is apps/indexer", () => {
    const packageRoot = resolve(__dirname, "../..");
    const repoRoot = resolve(packageRoot, "../..");
    const resolved = resolveIndexerConfigPath("apps/indexer/config/indexer.json", {
      cwd: packageRoot,
      moduleDir: resolve(packageRoot, "src/config"),
    });
    expect(resolved).toBe(resolve(repoRoot, "apps/indexer/config/indexer.json"));
  });

  it("keeps an absolute INDEXER_CONFIG path unchanged", () => {
    const dir = mkdtempSync(join(tmpdir(), "indexer-config-"));
    const absolute = join(dir, "indexer.json");
    writeFileSync(absolute, "{}");
    expect(resolveIndexerConfigPath(absolute)).toBe(absolute);
  });

  it("throws when INDEXER_CONFIG is set and the file does not exist", () => {
    const packageRoot = resolve(__dirname, "../..");
    expect(() =>
      resolveIndexerConfigPath("missing-indexer-config.json", {
        cwd: packageRoot,
        moduleDir: resolve(packageRoot, "src/config"),
      }),
    ).toThrow(/Indexer config not found: missing-indexer-config.json/);
  });

  it("throws when an absolute INDEXER_CONFIG path does not exist", () => {
    expect(() => resolveIndexerConfigPath("/app/apps/indexer/config/missing.json")).toThrow(
      /Indexer config not found/,
    );
  });
});

describe("indexer helpers", () => {
  it("chunks to 100 blocks", () => {
    const ranges = chunkBlockRange(1, 250, 100);
    expect(ranges).toEqual([
      { fromBlock: 1, toBlock: 100 },
      { fromBlock: 101, toBlock: 200 },
      { fromBlock: 201, toBlock: 250 },
    ]);
  });

  it("decodes ERC-20 transfers and large integers", () => {
    const decoded = decodeLog(ERC20_ABI as never, {
      address: "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e",
      topics: [
        "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
        "0x000000000000000000000000947c43d7f927c5cad1b4fc9879739aecdfdad5c6",
        "0x00000000000000000000000002084d532c708cb392942ae7f2a8abd3e8853f6d",
      ],
      data: "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
      blockNumber: "0x1",
      blockHash: "0x11",
      transactionHash: "0x22",
      logIndex: "0x0",
    });
    expect(decoded?.eventName).toBe("Transfer");
    expect(decoded?.args.value).toBe(
      "115792089237316195423570985008687907853269984665640564039457584007913129639935",
    );
  });
});
