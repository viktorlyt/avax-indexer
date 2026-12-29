import { chunkBlockRange, isRangeLimitError } from "../chunk";
import type { RawLog } from "../decode";

export type RpcBlock = {
  number: number;
  hash: string;
  parentHash: string;
  timestamp: number;
};

type JsonRpcResponse<T> = { result?: T; error?: { message?: string } };

export class RpcClient {
  constructor(
    private readonly url: string,
    private readonly timeoutMs = 8_000,
  ) {}

  async call<T>(method: string, params: unknown[]): Promise<T> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await fetch(this.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`RPC HTTP ${response.status}`);
        }
        const payload = (await response.json()) as JsonRpcResponse<T>;
        if (payload.error) {
          throw new Error(payload.error.message || "RPC error");
        }
        return payload.result as T;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (isRangeLimitError(lastError.message)) {
          throw lastError;
        }
        const delay = 200 * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delay));
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new Error("RPC request failed");
  }

  async chainId(): Promise<number> {
    return Number.parseInt(await this.call<string>("eth_chainId", []), 16);
  }

  async latestBlock(): Promise<number> {
    return Number.parseInt(await this.call<string>("eth_blockNumber", []), 16);
  }

  async getBlock(blockNumber: number): Promise<RpcBlock> {
    const block = await this.call<{
      number: string;
      hash: string;
      parentHash: string;
      timestamp: string;
    } | null>("eth_getBlockByNumber", [`0x${blockNumber.toString(16)}`, false]);
    if (!block) {
      throw new Error(`Block ${blockNumber} was not found`);
    }
    return {
      number: Number.parseInt(block.number, 16),
      hash: block.hash,
      parentHash: block.parentHash,
      timestamp: Number.parseInt(block.timestamp, 16),
    };
  }

  async getLogs(
    address: string,
    fromBlock: number,
    toBlock: number,
    maxRange: number,
  ): Promise<RawLog[]> {
    const ranges = chunkBlockRange(fromBlock, toBlock, Math.min(maxRange, 100));
    const logs: RawLog[] = [];
    for (const range of ranges) {
      logs.push(...(await this.getLogsRange(address, range.fromBlock, range.toBlock, 0)));
    }
    return logs;
  }

  private async getLogsRange(
    address: string,
    fromBlock: number,
    toBlock: number,
    depth: number,
  ): Promise<RawLog[]> {
    try {
      return await this.call<RawLog[]>("eth_getLogs", [
        {
          address,
          fromBlock: `0x${fromBlock.toString(16)}`,
          toBlock: `0x${toBlock.toString(16)}`,
        },
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const span = toBlock - fromBlock + 1;
      if (depth < 6 && span > 1 && isRangeLimitError(message)) {
        const mid = fromBlock + Math.floor((span - 1) / 2);
        const left = await this.getLogsRange(address, fromBlock, mid, depth + 1);
        const right = await this.getLogsRange(address, mid + 1, toBlock, depth + 1);
        return [...left, ...right];
      }
      throw error;
    }
  }
}
