import { chunkBlockRange, isRangeLimitError, MAX_LOG_RANGE, type BlockRange } from "./chunk";
import type { RawLog } from "./decode";
import { NETWORKS, type NetworkId } from "./networks";

const RPC_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 20_000;
const MAX_CONCURRENCY = 2;

type CacheEntry = { expires: number; value: unknown };
const cache = new Map<string, CacheEntry>();

type JsonRpcSuccess<T> = { result: T };
type JsonRpcError = { error: { message?: string; code?: number } };

function cacheGet<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expires) {
    cache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function cacheSet(key: string, value: unknown) {
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, value });
}

export function rpcUrlFor(network: NetworkId): string {
  return NETWORKS[network].rpcUrl;
}

export async function rpcCall<T>(
  network: NetworkId,
  method: string,
  params: unknown[],
): Promise<T> {
  const url = rpcUrlFor(network);
  const cacheKey = `${network}:${method}:${JSON.stringify(params)}`;
  const cached = cacheGet<T>(cacheKey);
  if (cached !== undefined) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`RPC HTTP ${response.status}`);
    }
    const payload = (await response.json()) as JsonRpcSuccess<T> & JsonRpcError;
    if (payload.error) {
      throw new Error(payload.error.message || "RPC error");
    }
    cacheSet(cacheKey, payload.result);
    return payload.result;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("The Avalanche RPC request timed out.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;
  async function run() {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await worker(items[current]);
    }
  }
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => run());
  await Promise.all(runners);
  return results;
}

async function getLogsForRange(
  network: NetworkId,
  address: string,
  range: BlockRange,
  depth = 0,
): Promise<RawLog[]> {
  try {
    return await rpcCall<RawLog[]>(network, "eth_getLogs", [
      {
        fromBlock: `0x${range.fromBlock.toString(16)}`,
        toBlock: `0x${range.toBlock.toString(16)}`,
        address,
      },
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const span = range.toBlock - range.fromBlock + 1;
    if (depth < 6 && span > 1 && isRangeLimitError(message)) {
      const mid = range.fromBlock + Math.floor((span - 1) / 2);
      const left = await getLogsForRange(
        network,
        address,
        { fromBlock: range.fromBlock, toBlock: mid },
        depth + 1,
      );
      const right = await getLogsForRange(
        network,
        address,
        { fromBlock: mid + 1, toBlock: range.toBlock },
        depth + 1,
      );
      return [...left, ...right];
    }
    throw error;
  }
}

export async function fetchLatestBlock(network: NetworkId): Promise<number> {
  const hex = await rpcCall<string>(network, "eth_blockNumber", []);
  return Number.parseInt(hex, 16);
}

export async function fetchChainId(network: NetworkId): Promise<number> {
  const hex = await rpcCall<string>(network, "eth_chainId", []);
  return Number.parseInt(hex, 16);
}

export async function fetchLogs(
  network: NetworkId,
  address: string,
  fromBlock: number,
  toBlock: number,
): Promise<RawLog[]> {
  const ranges = chunkBlockRange(fromBlock, toBlock, MAX_LOG_RANGE);
  const chunks = await mapPool(ranges, MAX_CONCURRENCY, (range) =>
    getLogsForRange(network, address, range),
  );
  return chunks.flat();
}

export async function fetchTimestamps(
  network: NetworkId,
  blockNumbers: string[],
): Promise<Record<string, number>> {
  const unique = [...new Set(blockNumbers)].slice(0, 40);
  const timestamps: Record<string, number> = {};
  await mapPool(unique, MAX_CONCURRENCY, async (blockNumber) => {
    try {
      const block = await rpcCall<{ timestamp: string } | null>(
        network,
        "eth_getBlockByNumber",
        [blockNumber, false],
      );
      if (block?.timestamp) {
        timestamps[blockNumber] = Number.parseInt(block.timestamp, 16);
        timestamps[BigInt(blockNumber).toString()] = timestamps[blockNumber];
      }
    } catch {
      // Time is optional; skip failed block lookups.
    }
    return null;
  });
  return timestamps;
}
