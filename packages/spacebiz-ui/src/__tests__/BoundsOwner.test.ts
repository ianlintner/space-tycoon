import { describe, it, expect } from "vitest";
import {
  markBoundsOwner,
  updateBoundsOwnerSize,
  isBoundsOwner,
  getBoundsOwnerSize,
  allowTextOverflow,
  isTextOverflowAllowed,
} from "../BoundsOwner.ts";

const container = () =>
  ({ list: [] }) as unknown as Phaser.GameObjects.Container;
const text = () => ({}) as unknown as Phaser.GameObjects.Text;

describe("bounds-owner metadata", () => {
  it("marks a container with its declared size", () => {
    const c = container();
    expect(isBoundsOwner(c)).toBe(false);
    markBoundsOwner(c, 233, 220);
    expect(isBoundsOwner(c)).toBe(true);
    expect(getBoundsOwnerSize(c)).toEqual({ width: 233, height: 220 });
  });

  it("updates size only on marked containers", () => {
    const plain = container();
    updateBoundsOwnerSize(plain, 10, 10);
    expect(isBoundsOwner(plain)).toBe(false);

    const owned = container();
    markBoundsOwner(owned, 100, 50);
    updateBoundsOwnerSize(owned, 120, 60);
    expect(getBoundsOwnerSize(owned)).toEqual({ width: 120, height: 60 });
  });

  it("opts text out of overflow reporting explicitly", () => {
    const t = text();
    expect(isTextOverflowAllowed(t)).toBe(false);
    // Masked marquee: intentional scroll, documented at the call site.
    allowTextOverflow(t);
    expect(isTextOverflowAllowed(t)).toBe(true);
  });
});
