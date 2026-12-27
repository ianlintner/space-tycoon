import { describe, expect, it } from "vitest";
import { getCompanyColor, PLAYER_COMPANY_COLOR } from "../companyColors.ts";
import { resolveRouteStyle } from "../Routes2D.ts";

function distance(a: number, b: number): number {
  const channel = (c: number, shift: number) => (c >> shift) & 0xff;
  return Math.hypot(
    ...[16, 8, 0].map((shift) => channel(a, shift) - channel(b, shift)),
  );
}

describe("company colors", () => {
  // New games name rivals ai-0, ai-1, ai-2, ...
  const rivals = Array.from({ length: 10 }, (_, i) => `ai-${i}`);

  it("never gives a rival a color that reads as the player's gold", () => {
    // The old amber sat 23 away from the player's route line and 52 away from
    // the player's legend swatch.
    const playerRoute = resolveRouteStyle("player", "default", undefined).color;
    for (const id of rivals) {
      const color = getCompanyColor(id);
      expect(distance(color, PLAYER_COMPANY_COLOR), id).toBeGreaterThan(60);
      expect(distance(color, playerRoute), id).toBeGreaterThan(60);
    }
  });

  it("gives the first ten rivals ten different colors", () => {
    expect(new Set(rivals.map(getCompanyColor)).size).toBe(10);
  });
});
