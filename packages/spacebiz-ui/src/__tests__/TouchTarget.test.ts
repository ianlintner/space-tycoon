import { describe, it, expect } from "vitest";
import { updateLayout } from "../Layout.ts";
import { isTouchLayout, touchSize, PHONE_TOUCH_SIZE } from "../TouchTarget.ts";

describe("touch targets", () => {
  it("keeps desktop layout sizes unchanged", () => {
    updateLayout(1280, 720);
    expect(isTouchLayout()).toBe(false);
    expect(touchSize(28)).toBe(28);
    expect(touchSize(60)).toBe(60);
  });

  it("raises small controls to ~44 CSS px on a phone landscape canvas", () => {
    // 750x342 CSS px -> 985x450 virtual canvas at Phaser FIT scale 0.76.
    updateLayout(985, 450);
    try {
      expect(isTouchLayout()).toBe(true);
      expect(touchSize(28)).toBe(PHONE_TOUCH_SIZE);
      expect(touchSize(16)).toBe(PHONE_TOUCH_SIZE);
      // Larger controls are never shrunk.
      expect(touchSize(76)).toBe(76);
    } finally {
      updateLayout(1280, 720);
    }
  });
});
