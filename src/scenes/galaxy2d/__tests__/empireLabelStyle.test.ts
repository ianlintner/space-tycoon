import { describe, expect, it } from "vitest";
import {
  EMPIRE_LABEL_ALPHA,
  EMPIRE_LABEL_STROKE_WIDTH,
  empireLabelFill,
} from "../empireLabelStyle.ts";

function relativeLuminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const channels = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

describe("empire label legibility", () => {
  it("lifts a dark empire colour well above the map background", () => {
    expect(relativeLuminance(empireLabelFill(0x102030))).toBeGreaterThan(0.35);
  });

  it("keeps the empire hue instead of replacing it with white", () => {
    expect(empireLabelFill(0xff0000)).toBe("#ffadad");
  });

  it("uses a nearly opaque fill and a thin stroke", () => {
    expect(EMPIRE_LABEL_ALPHA).toBeGreaterThanOrEqual(0.8);
    expect(EMPIRE_LABEL_STROKE_WIDTH).toBeLessThanOrEqual(2);
  });
});
