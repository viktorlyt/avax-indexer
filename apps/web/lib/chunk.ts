export const MAX_LOG_RANGE = 100;

export type BlockRange = {
  fromBlock: number;
  toBlock: number;
};

export function chunkBlockRange(
  fromBlock: number,
  toBlock: number,
  maxRange = MAX_LOG_RANGE,
): BlockRange[] {
  if (!Number.isInteger(fromBlock) || !Number.isInteger(toBlock)) {
    throw new Error("Block numbers must be integers.");
  }
  if (fromBlock < 0 || toBlock < 0) {
    throw new Error("Block numbers must be zero or greater.");
  }
  if (toBlock < fromBlock) {
    return [];
  }
  if (maxRange < 1) {
    throw new Error("maxRange must be at least 1.");
  }

  const ranges: BlockRange[] = [];
  let start = fromBlock;
  while (start <= toBlock) {
    const end = Math.min(start + maxRange - 1, toBlock);
    ranges.push({ fromBlock: start, toBlock: end });
    start = end + 1;
  }
  return ranges;
}

export function latestRange(latestBlock: number, span: number): BlockRange {
  const safeSpan = Math.max(1, span);
  const fromBlock = Math.max(0, latestBlock - safeSpan + 1);
  return { fromBlock, toBlock: latestBlock };
}

export function isRangeLimitError(message: string): boolean {
  const text = message.toLowerCase();
  return (
    text.includes("range") ||
    text.includes("limit") ||
    text.includes("too many") ||
    text.includes("query returned more than") ||
    text.includes("exceed") ||
    text.includes("block range") ||
    text.includes("more than 100")
  );
}
