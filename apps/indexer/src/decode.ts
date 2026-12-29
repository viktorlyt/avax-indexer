import { decodeEventLog, type Abi, type Hex } from "viem";
import { jsonSafe } from "./json";

export type RawLog = {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  logIndex: string;
  removed?: boolean;
};

export type DecodedIndexerEvent = {
  eventName: string;
  args: Record<string, string>;
};

export function decodeLog(abi: Abi, log: RawLog): DecodedIndexerEvent | null {
  try {
    const result = decodeEventLog({
      abi,
      data: log.data as Hex,
      topics: log.topics as [Hex, ...Hex[]],
      strict: false,
    });
    const args: Record<string, string> = {};
    if (result.args && typeof result.args === "object") {
      for (const [key, value] of Object.entries(result.args as unknown as Record<string, unknown>)) {
        if (Number.isNaN(Number(key))) {
          args[key] = typeof value === "bigint" ? value.toString() : String(jsonSafe(value));
        }
      }
    }
    return { eventName: result.eventName ?? "Unknown", args };
  } catch {
    return null;
  }
}
