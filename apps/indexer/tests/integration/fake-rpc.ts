import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { AddressInfo } from "node:net";

export type FakeLog = {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  logIndex: string;
};

export type FakeBlock = {
  number: number;
  hash: string;
  parentHash: string;
  timestamp: number;
  logs: FakeLog[];
};

export class FakeRpc {
  chainId = 43114;
  blocks = new Map<number, FakeBlock>();
  server: Server | null = null;
  url = "";
  maxRange = 100;

  setBlock(block: FakeBlock) {
    this.blocks.set(block.number, block);
  }

  latest(): number {
    return Math.max(0, ...this.blocks.keys());
  }

  async start(): Promise<string> {
    this.server = createServer((req, res) => this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    const address = this.server.address() as AddressInfo;
    this.url = `http://127.0.0.1:${address.port}`;
    return this.url;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve, reject) => {
      this.server!.close((error) => (error ? reject(error) : resolve()));
    });
    this.server = null;
  }

  private handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk as Buffer));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        method: string;
        params: unknown[];
      };
      try {
        const result = this.dispatch(body.method, body.params);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
      } catch (error) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            error: { message: error instanceof Error ? error.message : "error" },
          }),
        );
      }
    });
  }

  private dispatch(method: string, params: unknown[]): unknown {
    if (method === "eth_chainId") return `0x${this.chainId.toString(16)}`;
    if (method === "eth_blockNumber") return `0x${this.latest().toString(16)}`;
    if (method === "eth_getBlockByNumber") {
      const number = Number.parseInt(String(params[0]), 16);
      const block = this.blocks.get(number);
      if (!block) return null;
      return {
        number: `0x${block.number.toString(16)}`,
        hash: block.hash,
        parentHash: block.parentHash,
        timestamp: `0x${block.timestamp.toString(16)}`,
      };
    }
    if (method === "eth_getLogs") {
      const filter = params[0] as { fromBlock: string; toBlock: string; address?: string };
      const from = Number.parseInt(filter.fromBlock, 16);
      const to = Number.parseInt(filter.toBlock, 16);
      if (to - from + 1 > this.maxRange) {
        throw new Error("block range limit exceeded");
      }
      const logs: FakeLog[] = [];
      for (let n = from; n <= to; n += 1) {
        const block = this.blocks.get(n);
        if (!block) continue;
        for (const log of block.logs) {
          if (!filter.address || log.address.toLowerCase() === filter.address.toLowerCase()) {
            logs.push(log);
          }
        }
      }
      return logs;
    }
    throw new Error(`unsupported method ${method}`);
  }
}

export function transferLog(options: {
  block: FakeBlock;
  address: string;
  tx: string;
  logIndex: number;
  value?: string;
}): FakeLog {
  return {
    address: options.address,
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      "0x000000000000000000000000947c43d7f927c5cad1b4fc9879739aecdfdad5c6",
      "0x00000000000000000000000002084d532c708cb392942ae7f2a8abd3e8853f6d",
    ],
    data: options.value ?? "0x0000000000000000000000000000000000000000000000000000000000000001",
    blockNumber: `0x${options.block.number.toString(16)}`,
    blockHash: options.block.hash,
    transactionHash: options.tx,
    logIndex: `0x${options.logIndex.toString(16)}`,
  };
}
