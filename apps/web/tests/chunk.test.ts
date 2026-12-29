import { describe, expect, it } from "vitest";
import { chunkBlockRange, latestRange } from "../lib/chunk";

describe("chunkBlockRange", () => {
  it("splits ranges into chunks of at most 100 blocks", () => {
    const ranges = chunkBlockRange(1000, 1299, 100);
    expect(ranges).toHaveLength(3);
    expect(ranges[0]).toEqual({ fromBlock: 1000, toBlock: 1099 });
    expect(ranges[1]).toEqual({ fromBlock: 1100, toBlock: 1199 });
    expect(ranges[2]).toEqual({ fromBlock: 1200, toBlock: 1299 });
    for (const range of ranges) {
      expect(range.toBlock - range.fromBlock + 1).toBeLessThanOrEqual(100);
    }
  });

  it("builds a latest 100-block window", () => {
    expect(latestRange(500, 100)).toEqual({ fromBlock: 401, toBlock: 500 });
  });
});
