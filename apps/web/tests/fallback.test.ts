import { describe, expect, it } from "vitest";
import { loadSamplePayload, shouldUseSampleFallback } from "../lib/fallback";
import { SAMPLE_BANNER } from "../lib/networks";
import { validateSettings } from "../lib/storage";

describe("demo fallback", () => {
  it("uses sample data only when live RPC fails", () => {
    expect(shouldUseSampleFallback(true, 0)).toBe(true);
    expect(shouldUseSampleFallback(false, 0)).toBe(false);
    expect(shouldUseSampleFallback(false, 4)).toBe(false);
  });

  it("loads recorded sample events with the unavailable banner", () => {
    const payload = loadSamplePayload(
      "c-chain",
      "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
      "unavailable",
    );
    expect(payload).not.toBeNull();
    expect(payload?.banner).toBe(SAMPLE_BANNER);
    expect(payload?.source).toBe("sample");
    expect(payload?.events.length).toBeGreaterThan(0);
    expect(payload?.synthetic).toBe(false);
  });

  it("falls back to default settings when saved data is invalid", () => {
    expect(validateSettings({ network: "nope", range: 12 }).network).toBe("c-chain");
    expect(validateSettings(null).range).toBe(100);
  });
});
