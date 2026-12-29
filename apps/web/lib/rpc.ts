import { chunkBlockRange, isRangeLimitError, MAX_LOG_RANGE, type BlockRange } from "./chunk";
import type { RawLog } from "./decode";
import { NETWORKS, type NetworkId } from "./networks";

const RPC_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 20_000;
const MAX_CONCURRENCY = 2;
const RPC_MAX_ATTEMPTS = 3;
const BATCH_MAX_ATTEMPTS = 2;
const TIMESTAMP_BATCH_SIZE = 40;
export const EVENTS_DEADLINE_MS = 18_000;

type CacheEntry = { expires: number; value: unknown };
const cache = new Map<string, CacheEntry>();

type JsonRpcSuccess<T> = { id?: number; result: T };
type JsonRpcError = { id?: number; error: { message?: string; code?: number } };
type RpcOptions = { deadline?: number };

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params: unknown[];
};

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

export function resetRpcCache() {
  cache.clear();
}

export function rpcUrlFor(network: NetworkId): string {
  return NETWORKS[network].rpcUrl;
}

function remainingTimeout(deadline?: number): number {
  if (deadline == null) return RPC_TIMEOUT_MS;
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw new Error("The Avalanche RPC request timed out.");
  }
  return Math.min(RPC_TIMEOUT_MS, remaining);
}

function retryDelay(attempt: number, retryAfterHeader: string | null, deadline?: number): number {
  const retryAfter = Number(retryAfterHeader);
  const requested =
    Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 2_000) : 250 * 2 ** attempt;
  if (deadline == null) return requested;
  return Math.max(0, Math.min(requested, deadline - Date.now()));
}

function isRetryable(message: string): boolean {
  return /HTTP 429|HTTP 5\d\d|timed out|Unexpected token|JSON/i.test(message);
}

async function postRpc(network: NetworkId, body: unknown, deadline?: number): Promise<unknown> {
  const timeoutMs = remainingTimeout(deadline);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(rpcUrlFor(network), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
    if (response.status === 429 || response.status >= 500) {
      const error = new Error(`RPC HTTP ${response.status}`) as Error & { retryAfter?: string | null };
      error.retryAfter = response.headers.get("retry-after");
      throw error;
    }
    if (!response.ok) {
      throw new Error(`RPC HTTP ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("The Avalanche RPC request timed out.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function rpcCall<T>(
  network: NetworkId,
  method: string,
  params: unknown[],
  options: RpcOptions = {},
): Promise<T> {
  const cacheKey = `${network}:${method}:${JSON.stringify(params)}`;
  const cached = cacheGet<T>(cacheKey);
  if (cached !== undefined) return cached;

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < RPC_MAX_ATTEMPTS; attempt += 1) {
    try {
      const payload = (await postRpc(
        network,
        { jsonrpc: "2.0", id: 1, method, params },
        options.deadline,
      )) as JsonRpcSuccess<T> & JsonRpcError;
      if (payload.error) {
        throw new Error(payload.error.message || "RPC error");
      }
      cacheSet(cacheKey, payload.result);
      return payload.result;
    } catch (error) {
      lastError =
        error instanceof Error ? error : new Error(String(error));
      if (attempt === RPC_MAX_ATTEMPTS - 1) break;
      if (!isRetryable(lastError.message)) {
        throw lastError;
      }
      const retryAfter = (lastError as Error & { retryAfter?: string | null }).retryAfter ?? null;
      const delay = retryDelay(attempt, retryAfter, options.deadline);
      if (delay > 0) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError ?? new Error("RPC request failed");
}

async function rpcBatch(
  network: NetworkId,
  requests: JsonRpcRequest[],
  options: RpcOptions = {},
): Promise<Array<JsonRpcSuccess<unknown> | JsonRpcError>> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < BATCH_MAX_ATTEMPTS; attempt += 1) {
    try {
      const payload = await postRpc(network, requests, options.deadline);
      if (!Array.isArray(payload)) {
        throw new Error("RPC batch response was not an array");
      }
      return payload as Array<JsonRpcSuccess<unknown> | JsonRpcError>;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt === BATCH_MAX_ATTEMPTS - 1) break;
      if (!isRetryable(lastError.message) && !/batch response was not an array/i.test(lastError.message)) {
        throw lastError;
      }
      const retryAfter = (lastError as Error & { retryAfter?: string | null }).retryAfter ?? null;
      const delay = retryDelay(attempt, retryAfter, options.deadline);
      if (delay > 0) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError ?? new Error("RPC batch request failed");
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
  options: RpcOptions = {},
): Promise<RawLog[]> {
  try {
    return await rpcCall<RawLog[]>(
      network,
      "eth_getLogs",
      [
        {
          fromBlock: `0x${range.fromBlock.toString(16)}`,
          toBlock: `0x${range.toBlock.toString(16)}`,
          address,
        },
      ],
      options,
    );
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
        options,
      );
      const right = await getLogsForRange(
        network,
        address,
        { fromBlock: mid + 1, toBlock: range.toBlock },
        depth + 1,
        options,
      );
      return [...left, ...right];
    }
    throw error;
  }
}

export async function fetchLatestBlock(network: NetworkId, options: RpcOptions = {}): Promise<number> {
  const hex = await rpcCall<string>(network, "eth_blockNumber", [], options);
  return Number.parseInt(hex, 16);
}

export async function fetchChainId(network: NetworkId, options: RpcOptions = {}): Promise<number> {
  const hex = await rpcCall<string>(network, "eth_chainId", [], options);
  return Number.parseInt(hex, 16);
}

export async function fetchLogs(
  network: NetworkId,
  address: string,
  fromBlock: number,
  toBlock: number,
  options: RpcOptions = {},
): Promise<RawLog[]> {
  const ranges = chunkBlockRange(fromBlock, toBlock, MAX_LOG_RANGE);
  const chunks = await mapPool(ranges, MAX_CONCURRENCY, (range) =>
    getLogsForRange(network, address, range, 0, options),
  );
  return chunks.flat();
}

function recordTimestamp(
  timestamps: Record<string, number>,
  blockNumber: string,
  timestampHex: string,
) {
  const timestamp = Number.parseInt(timestampHex, 16);
  timestamps[blockNumber] = timestamp;
  timestamps[BigInt(blockNumber).toString()] = timestamp;
  cacheSet(`timestamp:${blockNumber}`, timestamp);
  cacheSet(`timestamp:${BigInt(blockNumber).toString()}`, timestamp);
}

function readCachedTimestamp(blockNumber: string): number | undefined {
  return (
    cacheGet<number>(`timestamp:${blockNumber}`) ??
    cacheGet<number>(`timestamp:${BigInt(blockNumber).toString()}`)
  );
}

async function fetchTimestampsIndividually(
  network: NetworkId,
  blockNumbers: string[],
  timestamps: Record<string, number>,
  options: RpcOptions,
) {
  await mapPool(blockNumbers, MAX_CONCURRENCY, async (blockNumber) => {
    const block = await rpcCall<{ timestamp: string } | null>(
      network,
      "eth_getBlockByNumber",
      [blockNumber, false],
      options,
    );
    if (block?.timestamp) {
      recordTimestamp(timestamps, blockNumber, block.timestamp);
    }
    return timestamps[blockNumber] ?? null;
  });
}

export async function fetchTimestamps(
  network: NetworkId,
  blockNumbers: string[],
  options: RpcOptions = {},
): Promise<Record<string, number>> {
  const unique = [...new Set(blockNumbers)];
  const timestamps: Record<string, number> = {};
  const missing: string[] = [];

  for (const blockNumber of unique) {
    const cached = readCachedTimestamp(blockNumber);
    if (cached !== undefined) {
      timestamps[blockNumber] = cached;
      timestamps[BigInt(blockNumber).toString()] = cached;
    } else {
      missing.push(blockNumber);
    }
  }

  const batches: string[][] = [];
  for (let index = 0; index < missing.length; index += TIMESTAMP_BATCH_SIZE) {
    batches.push(missing.slice(index, index + TIMESTAMP_BATCH_SIZE));
  }

  await mapPool(batches, MAX_CONCURRENCY, async (batch) => {
    if (batch.length === 0) return null;
    try {
      const requests = batch.map((blockNumber, index) => ({
        jsonrpc: "2.0" as const,
        id: index + 1,
        method: "eth_getBlockByNumber",
        params: [blockNumber, false],
      }));
      const payload = await rpcBatch(network, requests, options);
      const byId = new Map(payload.map((item) => [item.id, item]));
      const failed: string[] = [];
      for (const [index, blockNumber] of batch.entries()) {
        const item = byId.get(index + 1);
        const result =
          item && "result" in item
            ? (item.result as { timestamp?: string } | null)
            : null;
        if (result?.timestamp) {
          recordTimestamp(timestamps, blockNumber, result.timestamp);
        } else {
          failed.push(blockNumber);
        }
      }
      if (failed.length > 0) {
        await fetchTimestampsIndividually(network, failed, timestamps, options);
      }
    } catch {
      await fetchTimestampsIndividually(network, batch, timestamps, options);
    }
    return null;
  });

  return timestamps;
}
