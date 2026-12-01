import { describe, it, expect } from "vitest";
import { getReportHandoffDelayMs } from "../SimPlaybackScene.ts";

describe("getReportHandoffDelayMs", () => {
  it("hands off immediately when playback was skipped, regardless of profit", () => {
    expect(getReportHandoffDelayMs(0, true)).toBe(0);
    expect(getReportHandoffDelayMs(-1000, true)).toBe(0);
    expect(getReportHandoffDelayMs(50_000, true)).toBe(0);
  });

  it("keeps a short beat after a natural finish", () => {
    expect(getReportHandoffDelayMs(100, false)).toBe(500);
    expect(getReportHandoffDelayMs(-100, false)).toBe(500);
  });

  it("keeps the longer beat for the large-profit milestone overlay", () => {
    expect(getReportHandoffDelayMs(5000, false)).toBe(2200);
    expect(getReportHandoffDelayMs(4999, false)).toBe(500);
  });
});
