import { describe, expect, it } from "vitest";
import {
  classifyOverflow,
  nearestBoundsOwner,
  rectContains,
  rectContainsPoint,
  type LayoutRect,
} from "../layoutBounds.ts";

const viewport: LayoutRect = { x: 0, y: 0, width: 1280, height: 720 };
const panel: LayoutRect = { x: 250, y: 40, width: 233, height: 220 };

describe("layout bounds helpers", () => {
  it("accepts a rect inside another rect", () => {
    expect(
      rectContains(viewport, { x: 10, y: 10, width: 100, height: 20 }),
    ).toBe(true);
  });

  it("allows a one-pixel font-metric rounding margin", () => {
    expect(rectContains(panel, { x: 480, y: 50, width: 4, height: 10 })).toBe(
      true,
    );
  });

  it("rejects a rect more than one pixel outside", () => {
    expect(rectContains(panel, { x: 480, y: 50, width: 5, height: 10 })).toBe(
      false,
    );
  });

  it("finds the smallest owner containing a text centre", () => {
    const inner: LayoutRect = { x: 260, y: 50, width: 210, height: 200 };
    expect(
      nearestBoundsOwner({ x: 270, y: 60, width: 30, height: 10 }, [
        viewport,
        panel,
        inner,
        { x: 900, y: 300, width: 100, height: 100 },
      ]),
    ).toBe(inner);
  });

  it("returns no owner when no rect contains the centre", () => {
    expect(
      nearestBoundsOwner({ x: 10, y: 10, width: 10, height: 10 }, [panel]),
    ).toBeNull();
  });

  it("detects a point on the far edge of a rect", () => {
    expect(rectContainsPoint(panel, 483, 260)).toBe(true);
    expect(rectContainsPoint(panel, 484, 260)).toBe(false);
  });

  it("reports a panel overflow even when the text is inside the viewport", () => {
    const overflow = classifyOverflow(
      {
        scene: "GalaxySetupScene",
        text: "Helios Major-4094 (Tech World)",
        bounds: { x: 300, y: 90, width: 200, height: 14 },
      },
      viewport,
      panel,
    );
    expect(overflow).toEqual({
      scene: "GalaxySetupScene",
      text: "Helios Major-4094 (Tech World)",
      bounds: { x: 300, y: 90, width: 200, height: 14 },
      ownerKind: "panel",
      ownerBounds: panel,
    });
  });

  it("reports a viewport overflow when there is no panel owner", () => {
    const overflow = classifyOverflow(
      {
        scene: "MainMenuScene",
        text: "STAR FREIGHT TYCOON",
        bounds: { x: 100, y: 10, width: 1250, height: 50 },
      },
      viewport,
      null,
    );
    expect(overflow?.ownerKind).toBe("viewport");
    expect(overflow?.ownerBounds).toEqual(viewport);
  });

  it("returns null when text fits both its panel and the viewport", () => {
    expect(
      classifyOverflow(
        {
          scene: "GalaxySetupScene",
          text: "Core World",
          bounds: { x: 270, y: 90, width: 100, height: 14 },
        },
        viewport,
        panel,
      ),
    ).toBeNull();
  });
});
