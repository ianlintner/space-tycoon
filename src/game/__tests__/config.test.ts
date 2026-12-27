import { describe, it, expect } from "vitest";
import {
  calculateGameSize,
  BASE_HEIGHT,
  MIN_WIDTH,
  MAX_WIDTH,
  PHONE_LANDSCAPE_BASE_HEIGHT,
  PHONE_LANDSCAPE_MAX_CSS_HEIGHT,
} from "../calculateGameSize.ts";

describe("calculateGameSize", () => {
  describe("landscape (ratio >= 1)", () => {
    it("locks height to BASE_HEIGHT and scales width with the ratio", () => {
      const size = calculateGameSize(1920, 1080);
      expect(size.height).toBe(BASE_HEIGHT);
      // width ≈ 720 * (1920/1080) = 1280
      expect(size.width).toBe(Math.round(BASE_HEIGHT * (1920 / 1080)));
    });

    it("clamps width to MIN_WIDTH on near-square viewports and keeps the aspect", () => {
      // 720x720 ratio is 1.0 → width would be 720, but clamped to MIN_WIDTH
      // (960). Height must grow too so FIT mode still fills the frame.
      const size = calculateGameSize(720, 720);
      expect(size.width).toBe(MIN_WIDTH);
      expect(size.height).toBe(MIN_WIDTH);
    });

    it("clamps width to MAX_WIDTH on ultra-wide viewports and keeps the aspect", () => {
      const size = calculateGameSize(5120, 720); // ultra-wide ratio
      expect(size.width).toBe(MAX_WIDTH);
      expect(size.height).toBeCloseTo(MAX_WIDTH / (5120 / 720), 1);
    });

    // 16" MacBook Pro effective viewport — the new MAX_WIDTH cap of 2400
    // should easily accommodate this without clamping.
    it("scales width proportionally for the 16-inch MacBook viewport", () => {
      const size = calculateGameSize(1728, 1117);
      expect(size.height).toBe(BASE_HEIGHT);
      const expected = Math.round(BASE_HEIGHT * (1728 / 1117));
      expect(size.width).toBe(expected);
      expect(size.width).toBeLessThan(MAX_WIDTH);
    });

    // External 4K panel (16:9) — width comes out at 720 * 16/9 = 1280, well
    // under the new cap. MAX_WIDTH only activates for ultra-wide aspects.
    it("returns a 1280-wide canvas for a 2560x1440 16:9 panel", () => {
      const size = calculateGameSize(2560, 1440);
      expect(size.height).toBe(BASE_HEIGHT);
      expect(size.width).toBe(Math.round(BASE_HEIGHT * (2560 / 1440)));
      expect(size.width).toBeLessThan(MAX_WIDTH);
    });

    // MAX_WIDTH was bumped from 1920 to 2400 — confirm the new ceiling is
    // exposed and that an ultra-wide aspect ratio that previously clamped to
    // 1920 now resolves higher.
    it("uses the bumped MAX_WIDTH ceiling on ultra-wide aspects", () => {
      expect(MAX_WIDTH).toBe(2400);
      // 720 * (3.4) = 2448, which is between the old (1920) and new (2400) caps.
      const size = calculateGameSize(3440, 1000);
      expect(size.width).toBe(MAX_WIDTH);
    });

    it("is stable when called twice with the same inputs", () => {
      const a = calculateGameSize(1440, 900);
      const b = calculateGameSize(1440, 900);
      expect(a).toEqual(b);
    });

    // Regression for the resize feedback loop: when the source width is
    // already at MAX_WIDTH, sub-pixel changes in either axis must collapse
    // to the same clamped output. Otherwise the main.ts dedupe can't break
    // the loop on ultra-wide displays.
    it("collapses to the same size when the result is clamped to MAX_WIDTH", () => {
      const a = calculateGameSize(5120, 720);
      const b = calculateGameSize(5121, 720);
      expect(a).toEqual(b);
      expect(a.width).toBe(MAX_WIDTH);
    });
  });

  describe("short landscape phone (ratio >= 1, short viewport)", () => {
    it("uses a shorter virtual height at 844x390 so scaled text stays legible", () => {
      expect(calculateGameSize(844, 390)).toEqual({
        width: Math.round(PHONE_LANDSCAPE_BASE_HEIGHT * (844 / 390)),
        height: PHONE_LANDSCAPE_BASE_HEIGHT,
      });
    });

    it("never drops below MIN_WIDTH on a 4:3 phone landscape", () => {
      const size = calculateGameSize(667, 375);
      expect(size.width).toBe(MIN_WIDTH);
      // Aspect stays intact after the clamp: 960 / (667/375) ≈ 540.
      expect(size.height).toBeCloseTo(MIN_WIDTH / (667 / 375), 0);
    });

    it("keeps desktop sizing for a short but wide window", () => {
      expect(calculateGameSize(1280, 480)).toEqual({
        width: 1920,
        height: BASE_HEIGHT,
      });
    });

    it("keeps desktop sizing just above the phone-height threshold", () => {
      expect(
        calculateGameSize(844, PHONE_LANDSCAPE_MAX_CSS_HEIGHT + 1).height,
      ).toBe(BASE_HEIGHT);
    });

    it("leaves portrait sizing on the same aspect as the viewport", () => {
      const size = calculateGameSize(390, 844);
      expect(size.height).toBe(1600);
      expect(size.width).toBeCloseTo(1600 * (390 / 844), 0);
    });
  });

  describe("portrait (ratio < 1)", () => {
    it("locks width to MIN_WIDTH and scales height inversely", () => {
      const size = calculateGameSize(600, 1200); // ratio 0.5
      expect(size.height).toBe(1600);
      expect(size.width).toBe(800);
    });

    it("respects the 1600px portrait cap and keeps the aspect ratio", () => {
      const size = calculateGameSize(360, 800);
      expect(size.height).toBeLessThanOrEqual(1600);
      expect(size.width / size.height).toBeCloseTo(360 / 800, 2);
    });

    it("keeps the viewport aspect at every clamp boundary", () => {
      // Regression: fixed-height width clamps left FIT-mode letterboxing
      // (54px at 568x320, 659px at 1800x430).
      for (const [w, h] of [
        [568, 320],
        [1024, 900],
        [1800, 430],
        [720, 720],
        [5120, 720],
        [390, 844],
      ]) {
        const size = calculateGameSize(w, h);
        expect(size.width / size.height).toBeCloseTo(w / h, 2);
      }
    });
  });

  describe("defensive defaults", () => {
    it("falls back to safe values for zero or negative inputs", () => {
      const size = calculateGameSize(0, 0);
      expect(size.width).toBeGreaterThan(0);
      expect(size.height).toBeGreaterThan(0);
    });
  });
});
