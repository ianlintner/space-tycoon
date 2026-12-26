import { describe, it, expect } from "vitest";
import {
  resolveRouteStyle,
  routeGhostOpacity,
  segmentRoute,
} from "../Routes2D.ts";
import { getCompanyColor } from "../companyColors.ts";

describe("rival route styling", () => {
  it("assigns a stable distinct color per company", () => {
    expect(getCompanyColor("player")).toBe(getCompanyColor("player"));
    expect(getCompanyColor("ai-1")).toBe(getCompanyColor("ai-1"));
    expect(getCompanyColor("ai-1")).not.toBe(getCompanyColor("ai-2"));
  });

  it("draws player routes as thick solid bright lines and rivals as thinner dashed lines", () => {
    const player = resolveRouteStyle("player", "default", undefined);
    const rival = resolveRouteStyle("ai-1", "default", undefined);
    expect(player).toMatchObject({
      color: 0xffd178,
      width: 2.4,
      opacity: 0.9,
      dashed: false,
    });
    expect(rival).toMatchObject({
      color: getCompanyColor("ai-1"),
      width: 1.8,
      opacity: 0.72,
      dashed: true,
    });
    expect(segmentRoute(0, 0, 100, 0, player.dashed, 0)).toHaveLength(1);
    const dashes = segmentRoute(0, 0, 100, 0, rival.dashed, 0);
    expect(dashes.length).toBeGreaterThan(1);
    // A gap exists between consecutive dashes.
    expect(dashes[1][0]).toBeGreaterThan(dashes[0][2]);
  });

  it("ghosts companies other than the selected one", () => {
    const selected = resolveRouteStyle("ai-1", "default", undefined);
    const other = resolveRouteStyle("ai-2", "default", undefined);
    expect(routeGhostOpacity(selected.opacity, false)).toBeCloseTo(0.72);
    expect(routeGhostOpacity(other.opacity, true)).toBeLessThan(
      selected.opacity * 0.25,
    );
  });

  it("uses company colors in political mode without overriding an explicit map", () => {
    const override = new Map([["ai-1", 0x123456]]);
    expect(resolveRouteStyle("ai-1", "political", undefined).color).toBe(
      getCompanyColor("ai-1"),
    );
    expect(
      resolveRouteStyle("ai-1", "political", undefined, override).color,
    ).toBe(0x123456);
  });
});
