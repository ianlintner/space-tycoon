import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { updateLayout } from "../Layout.ts";
import {
  isTouchLayout,
  touchSize,
  touchMinPx,
  virtualPerCssPx,
  PHONE_TOUCH_CSS_PX,
  SHORT_LAYOUT_MAX_HEIGHT,
} from "../TouchTarget.ts";

/** Emulate the CSS viewport Phaser's FIT scale fits the canvas into. */
function setCssViewport(width: number, height: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: height,
  });
}

describe("touch targets", () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;

  beforeEach(() => {
    setCssViewport(originalWidth, originalHeight);
    updateLayout(1280, 720);
  });

  afterEach(() => {
    setCssViewport(originalWidth, originalHeight);
    updateLayout(1280, 720);
  });

  it("keeps desktop layout sizes unchanged", () => {
    expect(isTouchLayout()).toBe(false);
    expect(touchSize(28)).toBe(28);
    expect(touchSize(60)).toBe(60);
    expect(touchMinPx()).toBe(0);
    expect(virtualPerCssPx()).toBe(1);
  });

  it("derives the virtual minimum from the live CSS viewport", () => {
    // 750x342 CSS px -> 985x450 virtual canvas at FIT scale 0.76, so
    // 44 CSS px = 44 / 0.76 = 57.9 virtual px -> 58.
    setCssViewport(750, 342);
    updateLayout(985, 450);
    expect(isTouchLayout()).toBe(true);
    expect(touchMinPx()).toBe(58);
    expect(touchSize(28)).toBe(58);
    expect(touchSize(16)).toBe(58);
    // Larger controls are never shrunk.
    expect(touchSize(76)).toBe(76);
  });

  it("grows the minimum when the FIT scale drops (568x320 phone)", () => {
    // 568x320 CSS px -> 960x541 virtual (the MIN_WIDTH clamp pins the width
    // and derives the height), FIT scale 0.591, so the virtual minimum is
    // 44 / 0.591 = 74.4 -> 75 virtual px = 44.3 CSS px.
    setCssViewport(568, 320);
    updateLayout(960, 541);
    expect(isTouchLayout()).toBe(true);
    const min = touchMinPx();
    expect(min).toBeGreaterThan(58);
    expect(Number(((min * 320) / 541).toFixed(1))).toBeGreaterThanOrEqual(44);
    expect(touchSize(10)).toBe(min);
  });

  it("treats canvases taller than the short phone layout as desktop", () => {
    setCssViewport(1280, 800);
    updateLayout(1280, SHORT_LAYOUT_MAX_HEIGHT + 1);
    expect(isTouchLayout()).toBe(false);
    expect(touchSize(30)).toBe(30);
  });

  it("exposes the 44 CSS px minimum", () => {
    expect(PHONE_TOUCH_CSS_PX).toBe(44);
  });
});
