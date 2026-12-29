import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTimestamps, resetRpcCache, rpcCall } from "../lib/rpc";

type JsonRpcBody = {
  id?: number;
  method?: string;
  params?: unknown[];
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  resetRpcCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchTimestamps", () => {
  it("loads every unique block through JSON-RPC batches", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as JsonRpcBody[];
      expect(Array.isArray(body)).toBe(true);
      return jsonResponse(
        body.map((item) => ({
          jsonrpc: "2.0",
          id: item.id,
          result: { timestamp: "0x10" },
        })),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const blocks = Array.from({ length: 45 }, (_, index) => `0x${(1000 + index).toString(16)}`);
    const timestamps = await fetchTimestamps("c-chain", [...blocks, blocks[0]]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Object.keys(timestamps).filter((key) => key.startsWith("0x"))).toHaveLength(45);
    for (const block of blocks) {
      expect(timestamps[block]).toBe(16);
      expect(timestamps[BigInt(block).toString()]).toBe(16);
    }
  });

  it("falls back to individual requests when batching fails", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as JsonRpcBody | JsonRpcBody[];
      if (Array.isArray(body)) {
        return jsonResponse({ error: "batch unsupported" }, 400);
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: { timestamp: "0x20" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const timestamps = await fetchTimestamps("fuji", ["0x1", "0x2"]);
    expect(timestamps["0x1"]).toBe(32);
    expect(timestamps["0x2"]).toBe(32);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    expect(fetchMock.mock.calls.some((call) => Array.isArray(JSON.parse(String(call[1]?.body))))).toBe(
      true,
    );
    expect(fetchMock.mock.calls.some((call) => !Array.isArray(JSON.parse(String(call[1]?.body))))).toBe(
      true,
    );
  });

  it("keeps timestamp retries bounded", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: "nope" }, 503));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchTimestamps("c-chain", ["0xa", "0xb"])).rejects.toThrow(/RPC HTTP 503/);
    // Two batch attempts, then at most three individual attempts per block.
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(8);
  });
});

describe("rpc deadline", () => {
  it("stops retrying once the overall deadline has passed", async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const started = Date.now();
    await expect(
      rpcCall("c-chain", "eth_blockNumber", [], { deadline: Date.now() + 40 }),
    ).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
  });
});
