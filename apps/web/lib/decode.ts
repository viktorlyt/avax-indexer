import {
  decodeEventLog,
  getAddress,
  isAddress,
  type Abi,
  type Hex,
  type Log,
} from "viem";
import { ERC20_ABI } from "./networks";
import { jsonSafe } from "./json";

export type DecodedArg = {
  name: string;
  type: string;
  value: string;
};

export type DecodedEvent = {
  id: string;
  blockNumber: string;
  blockHash: string;
  timestamp: number | null;
  eventName: string;
  contractAddress: string;
  transactionHash: string;
  logIndex: number;
  args: DecodedArg[];
  from: string | null;
  to: string | null;
  amount: string | null;
  amountFormatted: string | null;
  synthetic: boolean;
};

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

export function normalizeAddress(address: string): `0x${string}` {
  if (!isAddress(address)) {
    throw new Error("Enter a valid 0x contract address.");
  }
  return getAddress(address);
}

export function parseAbiJson(text: string): Abi {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("ABI must be valid JSON.");
  }
  return validateAbi(parsed);
}

export function validateAbi(value: unknown): Abi {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("ABI must be a non-empty JSON array.");
  }
  for (const item of value) {
    if (!item || typeof item !== "object") {
      throw new Error("Each ABI entry must be an object.");
    }
    const entry = item as { type?: unknown; name?: unknown };
    if (typeof entry.type !== "string") {
      throw new Error("Each ABI entry needs a string type.");
    }
  }
  const hasEvent = value.some(
    (item) =>
      item &&
      typeof item === "object" &&
      (item as { type?: string }).type === "event",
  );
  if (!hasEvent) {
    throw new Error("ABI must include at least one event.");
  }
  return value as Abi;
}

function asString(value: unknown): string {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(jsonSafe(value));
}

function formatUnits(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fraction = abs % base;
  if (decimals === 0) {
    return `${negative ? "-" : ""}${whole.toString()}`;
  }
  const padded = fraction.toString().padStart(decimals, "0").replace(/0+$/, "");
  const rendered = padded ? `${whole.toString()}.${padded}` : whole.toString();
  return `${negative ? "-" : ""}${rendered}`;
}

export function decodeLogs(options: {
  logs: RawLog[];
  abi: Abi;
  timestamps?: Record<string, number>;
  decimals?: number | null;
  synthetic?: boolean;
}): DecodedEvent[] {
  const decoded: DecodedEvent[] = [];
  for (const log of options.logs) {
    if (log.removed) continue;
    try {
      const result = decodeEventLog({
        abi: options.abi,
        data: log.data as Hex,
        topics: log.topics as [Hex, ...Hex[]],
        strict: false,
      });
      const inputs =
        "inputs" in result && Array.isArray((result as { inputs?: unknown }).inputs)
          ? ((result as { inputs: { name: string; type: string }[] }).inputs ?? [])
          : [];
      const abiEvent = options.abi.find(
        (item) => item.type === "event" && item.name === result.eventName,
      );
      const eventInputs =
        abiEvent && abiEvent.type === "event" ? abiEvent.inputs : inputs;

      const argsRecord =
        result.args && typeof result.args === "object" && !Array.isArray(result.args)
          ? (result.args as unknown as Record<string, unknown>)
          : {};

      const args: DecodedArg[] = eventInputs.map((input, index) => {
        const named = input.name ? argsRecord[input.name] : undefined;
        const fallback = Array.isArray(result.args)
          ? (result.args as unknown[])[index]
          : undefined;
        const value = named ?? fallback ?? argsRecord[String(index)];
        return {
          name: input.name || `arg${index}`,
          type: input.type,
          value: asString(value),
        };
      });

      const from =
        args.find((arg) => arg.name === "from" || arg.name === "owner" || arg.name === "src")
          ?.value ?? null;
      const to =
        args.find(
          (arg) => arg.name === "to" || arg.name === "spender" || arg.name === "dst",
        )?.value ?? null;
      const amountArg = args.find(
        (arg) =>
          arg.type.startsWith("uint") &&
          (arg.name === "value" || arg.name === "amount" || arg.name === "wad"),
      );
      const amount = amountArg?.value ?? null;
      let amountFormatted: string | null = null;
      if (amount && options.decimals != null) {
        try {
          amountFormatted = formatUnits(BigInt(amount), options.decimals);
        } catch {
          amountFormatted = amount;
        }
      }

      const blockNumber = BigInt(log.blockNumber).toString();
      const logIndex = Number.parseInt(log.logIndex, 16);
      decoded.push({
        id: `${log.blockHash}:${log.transactionHash}:${logIndex}`,
        blockNumber,
        blockHash: log.blockHash,
        timestamp: options.timestamps?.[log.blockNumber] ?? options.timestamps?.[blockNumber] ?? null,
        eventName: result.eventName ?? "Unknown",
        contractAddress: getAddress(log.address),
        transactionHash: log.transactionHash,
        logIndex,
        args,
        from,
        to,
        amount,
        amountFormatted,
        synthetic: Boolean(options.synthetic),
      });
    } catch {
      // Skip logs that do not match the supplied ABI.
    }
  }

  return decoded.sort((a, b) => {
    const blockDiff = Number(BigInt(b.blockNumber) - BigInt(a.blockNumber));
    if (blockDiff !== 0) return blockDiff;
    return b.logIndex - a.logIndex;
  });
}

export const defaultErc20Abi = ERC20_ABI as unknown as Abi;

export function toViemLog(log: RawLog): Log {
  return {
    address: log.address as Hex,
    topics: log.topics as [Hex, ...Hex[]],
    data: log.data as Hex,
    blockNumber: BigInt(log.blockNumber),
    blockHash: log.blockHash as Hex,
    transactionHash: log.transactionHash as Hex,
    logIndex: Number.parseInt(log.logIndex, 16),
    transactionIndex: 0,
    removed: Boolean(log.removed),
  } as Log;
}
