import { describe, it, expect } from "vitest";
import {
  getReportHandoffDelayMs,
  getEventPopupPlacements,
} from "../SimPlaybackScene.ts";

describe("SimPlayback event popup placement", () => {
  const base = {
    contentTop: 48,
    rightPanelH: 240,
    bottomLimitY: 676,
    viewportW: 1280,
    popupW: 310,
  };

  it("starts the stack below the FINANCIAL REPORT panel, never over it", () => {
    const [p] = getEventPopupPlacements({
      ...base,
      heights: [{ name: 18, desc: 15 }],
    });
    expect(p.y).toBeGreaterThanOrEqual(base.contentTop + base.rightPanelH + 16);
    expect(p.x).toBe(base.viewportW - base.popupW - 12);
  });

  it("expands a 4-line description card and stacks the next card after it", () => {
    const placements = getEventPopupPlacements({
      ...base,
      heights: [
        { name: 18, desc: 60 }, // Temporal Echo, four lines
        { name: 18, desc: 15 },
      ],
    });
    expect(placements[0].cardH).toBeGreaterThan(96);
    expect(placements[1].y).toBe(placements[0].y + placements[0].cardH + 10);
    expect(placements[1].y + placements[1].cardH).toBeLessThanOrEqual(
      base.bottomLimitY,
    );
  });

  it("moves the stack left of the report panel with 12px clearance on tight viewports", () => {
    const placements = getEventPopupPlacements({
      ...base,
      bottomLimitY: 390,
      heights: [
        { name: 18, desc: 60 },
        { name: 18, desc: 45 },
        { name: 18, desc: 60 },
      ],
    });
    expect(placements[0].x + base.popupW).toBeLessThanOrEqual(
      base.viewportW - 220 - 12 - 12 + 1,
    );
    expect(placements[0].y).toBe(base.contentTop);
  });
});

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
