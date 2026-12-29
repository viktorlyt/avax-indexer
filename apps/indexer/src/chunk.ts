export const MAX_LOG_RANGE = 100;

export type BlockRange = { fromBlock: number; toBlock: number };

export function chunkBlockRange(
  fromBlock: number,
  toBlock: number,
  maxRange = MAX_LOG_RANGE,
): BlockRange[] {
  if (toBlock < fromBlock) return [];
  const ranges: BlockRange[] = [];
  let start = fromBlock;
  while (start <= toBlock) {
    const end = Math.min(start + maxRange - 1, toBlock);
    ranges.push({ fromBlock: start, toBlock: end });
    start = end + 1;
  }
  return ranges;
}

export function isRangeLimitError(message: string): boolean {
  const text = message.toLowerCase();
  return (
    text.includes("range") ||
    text.includes("limit") ||
    text.includes("too many") ||
    text.includes("exceed") ||
    text.includes("more than")
  );
}
