import { describe, it, expect } from "vitest";
import {
  getTickerViewport,
  TICKER_SIDE_INSET,
  TICKER_VERTICAL_PADDING,
} from "../HorizontalNewsTicker.ts";

describe("ticker viewport containment", () => {
  it("insets both sides and keeps the vertical centre", () => {
    const vp = getTickerViewport(48, 696, 1200, 24);
    expect(vp.x).toBe(48 + TICKER_SIDE_INSET);
    expect(vp.width).toBe(1200 - TICKER_SIDE_INSET * 2);
    expect(vp.y).toBe(696 + TICKER_VERTICAL_PADDING);
    expect(vp.height).toBe(24 - TICKER_VERTICAL_PADDING * 2);
    expect(vp.centerY).toBe(708);
  });

  it("never escapes the strip, at any reasonable size", () => {
    for (const width of [200, 800, 1200, 1800]) {
      for (const height of [18, 24, 36]) {
        const vp = getTickerViewport(0, 0, width, height);
        expect(vp.x).toBeGreaterThanOrEqual(0);
        expect(vp.y).toBeGreaterThanOrEqual(0);
        expect(vp.x + vp.width).toBeLessThanOrEqual(width);
        expect(vp.y + vp.height).toBeLessThanOrEqual(height);
        expect(vp.centerY).toBeGreaterThan(vp.y);
        expect(vp.centerY).toBeLessThan(vp.y + vp.height);
      }
    }
  });

  it("keeps a 14px line fully inside a 24px strip", () => {
    const vp = getTickerViewport(0, 0, 1000, 24);
    const lineTop = vp.centerY - 8.5;
    const lineBottom = vp.centerY + 8.5;
    expect(lineTop).toBeGreaterThanOrEqual(vp.y);
    expect(lineBottom).toBeLessThanOrEqual(vp.y + vp.height);
  });
});
