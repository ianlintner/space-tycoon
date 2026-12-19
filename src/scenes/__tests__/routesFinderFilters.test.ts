import { describe, it, expect } from "vitest";
import { isInDistanceBand, matchesScopeBand } from "../routesFinderFilters.ts";
import {
  getFinderLayoutMetrics,
  getFinderRangeLabel,
  planFinderColumns,
} from "../routesFinderLayout.ts";

describe("Route Finder legibility layout", () => {
  it("drops secondary columns on a phone landscape canvas", () => {
    const compact = planFinderColumns(780, true);
    const full = planFinderColumns(840, false);
    expect(compact.showEmpire).toBe(false);
    expect(compact.showTariff).toBe(false);
    expect(compact.showPrice).toBe(false);
    expect(compact.showDist).toBe(false);
    expect(compact.widths.origin).toBeGreaterThan(full.widths.origin);
    expect(compact.widths.destination).toBeGreaterThan(full.widths.destination);
    expect(compact.widths.profit).toBeGreaterThan(80);
    expect(full.showEmpire && full.showTariff && full.showPrice).toBe(true);
  });

  it("keeps From/To separated by at least 16px of cell padding", () => {
    for (const compact of [true, false]) {
      const plan = planFinderColumns(780, compact);
      expect(plan.widths.origin - 16).toBeGreaterThan(0);
      expect(plan.widths.destination - 16).toBeGreaterThan(0);
    }
  });

  it("flows filters into one row only on short canvases", () => {
    const phone = getFinderLayoutMetrics(378, 780, 450);
    const desktop = getFinderLayoutMetrics(648, 840, 720);
    expect(phone.short).toBe(true);
    expect(phone.filterRows).toBe(1);
    expect(desktop.filterRows).toBe(2);
    expect(phone.finderTableHeight).toBeGreaterThanOrEqual(170);
    expect(desktop.finderTableHeight).toBeGreaterThanOrEqual(390);
    const sum = Object.values(phone.dropdownWidths).reduce((a, b) => a + b, 0);
    expect(sum + 8 * 4).toBeLessThanOrEqual(780);
  });

  it("shows a range hint only when rows exceed the viewport", () => {
    expect(getFinderRangeLabel(1, 11, 92)).toBe(
      "Showing 1–11 of 92 · Scroll ↕",
    );
    expect(getFinderRangeLabel(1, 8, 8)).toBeNull();
    // Mid-scroll: first visible row moves down, label reflects the real range.
    expect(getFinderRangeLabel(5, 15, 92)).toBe(
      "Showing 5–15 of 92 · Scroll ↕",
    );
    // Empty table → no hint.
    expect(getFinderRangeLabel(1, 1, 0)).toBeNull();
    // Bounds are clamped into [1, total].
    expect(getFinderRangeLabel(90, 200, 92)).toBe(
      "Showing 90–92 of 92 · Scroll ↕",
    );
  });
});

describe("isInDistanceBand", () => {
  it("returns true for any distance when band is null", () => {
    expect(isInDistanceBand(0, null)).toBe(true);
    expect(isInDistanceBand(49.9, null)).toBe(true);
    expect(isInDistanceBand(50, null)).toBe(true);
    expect(isInDistanceBand(1000, null)).toBe(true);
  });

  it("classifies short routes (< 50)", () => {
    expect(isInDistanceBand(0, "short")).toBe(true);
    expect(isInDistanceBand(49.9, "short")).toBe(true);
    expect(isInDistanceBand(50, "short")).toBe(false);
    expect(isInDistanceBand(150, "short")).toBe(false);
  });

  it("classifies medium routes (50–150 inclusive)", () => {
    expect(isInDistanceBand(50, "medium")).toBe(true);
    expect(isInDistanceBand(100, "medium")).toBe(true);
    expect(isInDistanceBand(150, "medium")).toBe(true);
    expect(isInDistanceBand(49.9, "medium")).toBe(false);
    expect(isInDistanceBand(150.1, "medium")).toBe(false);
  });

  it("classifies long routes (> 150)", () => {
    expect(isInDistanceBand(150, "long")).toBe(false);
    expect(isInDistanceBand(150.1, "long")).toBe(true);
    expect(isInDistanceBand(1000, "long")).toBe(true);
  });

  it("partitions every distance into exactly one of short/medium/long", () => {
    for (const d of [0, 25, 49.9, 50, 75, 150, 150.01, 200, 1000]) {
      const bands = (["short", "medium", "long"] as const).filter((b) =>
        isInDistanceBand(d, b),
      );
      expect(bands.length).toBe(1);
    }
  });
});

describe("matchesScopeBand", () => {
  it("matches every route when band is null", () => {
    expect(matchesScopeBand("s1", "s1", "e1", "e1", null)).toBe(true);
    expect(matchesScopeBand("s1", "s2", "e1", "e2", null)).toBe(true);
    expect(matchesScopeBand("s1", "s2", null, null, null)).toBe(true);
  });

  it("system: same system regardless of empire resolution", () => {
    expect(matchesScopeBand("s1", "s1", "e1", "e1", "system")).toBe(true);
    expect(matchesScopeBand("s1", "s1", null, null, "system")).toBe(true);
    expect(matchesScopeBand("s1", "s2", "e1", "e1", "system")).toBe(false);
  });

  it("empire: cross-system, same empire OR unresolved empire", () => {
    expect(matchesScopeBand("s1", "s2", "e1", "e1", "empire")).toBe(true);
    // unresolved empire → defaults to interstellar bucket, not interEmpire
    expect(matchesScopeBand("s1", "s2", "e1", null, "empire")).toBe(true);
    expect(matchesScopeBand("s1", "s2", null, "e1", "empire")).toBe(true);
    expect(matchesScopeBand("s1", "s2", null, null, "empire")).toBe(true);
    // strictly cross-empire belongs to interEmpire, not interstellar
    expect(matchesScopeBand("s1", "s2", "e1", "e2", "empire")).toBe(false);
    // local routes never match interstellar
    expect(matchesScopeBand("s1", "s1", "e1", "e1", "empire")).toBe(false);
  });

  it("galactic: cross-system AND both empires resolved AND distinct", () => {
    expect(matchesScopeBand("s1", "s2", "e1", "e2", "galactic")).toBe(true);
    expect(matchesScopeBand("s1", "s2", "e1", "e1", "galactic")).toBe(false);
    expect(matchesScopeBand("s1", "s2", "e1", null, "galactic")).toBe(false);
    expect(matchesScopeBand("s1", "s2", null, "e2", "galactic")).toBe(false);
    expect(matchesScopeBand("s1", "s1", "e1", "e2", "galactic")).toBe(false);
  });

  it("partitions every cross-system route into empire XOR galactic", () => {
    const cases: Array<[string | null, string | null]> = [
      ["e1", "e1"],
      ["e1", "e2"],
      ["e1", null],
      [null, "e2"],
      [null, null],
    ];
    for (const [oe, de] of cases) {
      const inter = matchesScopeBand("s1", "s2", oe, de, "empire");
      const cross = matchesScopeBand("s1", "s2", oe, de, "galactic");
      expect(inter !== cross).toBe(true);
    }
  });
});
