import { describe, expect, it } from "vitest";
import { placeHQBadge, rectsOverlap } from "../hqBadgeLayout.ts";
import type { LabelRect } from "../hqBadgeLayout.ts";

const bounds: LabelRect = { x0: 100, x1: 900, y0: 80, y1: 640 };

function place(
  over: Partial<Parameters<typeof placeHQBadge>[0]> = {},
): LabelRect | null {
  return placeHQBadge({
    anchorX: 500,
    markerTop: 300,
    markerBottom: 330,
    width: 90,
    height: 15,
    obstacles: [],
    bounds,
    ...over,
  });
}

describe("placeHQBadge", () => {
  it("centres the badge just above its marker", () => {
    expect(place()).toEqual({ x0: 455, x1: 545, y0: 283, y1: 298 });
  });

  it("keeps neighbouring HQ badges from overprinting each other", () => {
    const placed: LabelRect[] = [];
    for (const anchorX of [500, 510, 520, 530]) {
      const rect = place({ anchorX, obstacles: placed });
      expect(rect).not.toBeNull();
      for (const other of placed) {
        expect(rectsOverlap(rect!, other)).toBe(false);
      }
      placed.push(rect!);
    }
  });

  it("slides inward instead of running off the left or right edge", () => {
    expect(place({ anchorX: 104 })?.x0).toBe(bounds.x0);
    expect(place({ anchorX: 896 })?.x1).toBe(bounds.x1);
  });

  it("stays inside the map when the marker touches the top edge", () => {
    const rect = place({ markerTop: 70, markerBottom: 100 });
    expect(rect!.y0).toBeGreaterThanOrEqual(bounds.y0);
  });

  it("tries below the marker when everything above is taken", () => {
    const rect = place({
      obstacles: [{ x0: 100, x1: 900, y0: 80, y1: 300 }],
    });
    expect(rect!.y0).toBeGreaterThanOrEqual(330);
  });

  it("gives up when no slot is free", () => {
    expect(place({ obstacles: [bounds] })).toBeNull();
  });
});
