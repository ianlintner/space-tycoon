import { describe, it, expect } from "vitest";
import {
  HALFTIME_BANNER_GAP,
  HALFTIME_MIN_HEIGHT,
  TR_TAB_H,
  halftimeBandHeight,
  halftimeWrapWidth,
  measureHalftimeBannerHeight,
  placeHalftimeBanner,
} from "../turnReportHalftimeBanner.ts";

/**
 * Real `getLayout()` metrics at 1280x720 (see spacebiz-ui/Layout.ts):
 *   contentTop = hudTopBarHeight = 48
 *   contentHeight = h - 48 - 0 - 24 = 648
 *   hudBottomBarTop = h - 0 - 24 = 696 = contentTop + contentHeight
 * The content box is [contentTop, contentTop + contentHeight]; the report's
 * tab strip and banner band live inside it and the panel row must end exactly
 * on its bottom edge (the ticker top), never past it.
 */
const REAL = {
  contentTop: 48,
  mainContentLeft: 250,
  mainContentWidth: 900,
  contentHeight: 648,
};
const CONTENT_BOTTOM = REAL.contentTop + REAL.contentHeight; // 696

describe("halftime banner geometry", () => {
  it("collapses the reserved band when there is no banner", () => {
    const placed = placeHalftimeBanner(REAL, false);
    expect(placed.bandHeight).toBe(0);
    expect(placed.height).toBe(0);
    // Panels start right below the tab strip, exactly as before the banner.
    expect(placed.panelTop).toBe(REAL.contentTop + TR_TAB_H);
    // ...and still end on the content box bottom (ticker top).
    expect(placed.panelTop + placed.panelHeight).toBe(CONTENT_BOTTOM);
  });

  it("starts every panel below the reserved banner band", () => {
    const placed = placeHalftimeBanner(REAL, true, 20);
    const bandTop = REAL.contentTop + TR_TAB_H;
    // The banner box occupies [bandTop, bandTop + height]; the panel row must
    // start below the box AND below the gap that separates it from the first
    // panel title, so the two never overlap.
    expect(placed.panelTop).toBeGreaterThanOrEqual(bandTop + placed.height);
    expect(placed.panelTop).toBe(bandTop + placed.height + HALFTIME_BANNER_GAP);
    // The banner centre sits inside its own box.
    expect(placed.cy).toBe(bandTop + placed.height / 2);
  });

  it("keeps the panel bottom on the content box bottom (ticker top)", () => {
    for (const hasBanner of [false, true]) {
      for (const labelH of [0, 20, 60]) {
        const placed = placeHalftimeBanner(REAL, hasBanner, labelH);
        expect(placed.contentBottom).toBe(CONTENT_BOTTOM);
        // The contract: contentBottom - panelTop == panelHeight, so the panel
        // row fills the box and does not spill past the ticker top.
        expect(placed.panelTop + placed.panelHeight).toBe(CONTENT_BOTTOM);
        expect(placed.panelTop).toBeGreaterThanOrEqual(REAL.contentTop);
      }
    }
  });

  it("grows the banner (and the band) when the wrapped text is taller", () => {
    const oneLine = placeHalftimeBanner(REAL, true, 20);
    const wrapped = placeHalftimeBanner(REAL, true, 60);
    expect(oneLine.height).toBe(HALFTIME_MIN_HEIGHT);
    expect(wrapped.height).toBeGreaterThan(oneLine.height);
    expect(wrapped.bandHeight).toBeGreaterThan(oneLine.bandHeight);
    // The taller banner pushes the panels further down and shrinks them, but
    // the bottom stays pinned to contentBottom.
    expect(wrapped.panelTop).toBeGreaterThan(oneLine.panelTop);
    expect(wrapped.panelHeight).toBeLessThan(oneLine.panelHeight);
    expect(wrapped.panelTop + wrapped.panelHeight).toBe(CONTENT_BOTTOM);
  });

  it("never drops below the minimum height for an empty label", () => {
    expect(measureHalftimeBannerHeight(0)).toBe(HALFTIME_MIN_HEIGHT);
    expect(placeHalftimeBanner(REAL, true, 0).height).toBe(HALFTIME_MIN_HEIGHT);
    expect(halftimeBandHeight(false, 34)).toBe(0);
    expect(halftimeBandHeight(true, 34)).toBe(34 + HALFTIME_BANNER_GAP);
  });

  it("re-wraps to the narrower width on resize and reserves a taller band", () => {
    const wide = placeHalftimeBanner(REAL, true, 20);
    const narrowL = {
      ...REAL,
      mainContentWidth: 420,
      contentHeight: 420,
      contentTop: 48,
    };
    const narrow = placeHalftimeBanner(narrowL, true, 60);
    expect(narrow.wrapWidth).toBeLessThan(wide.wrapWidth);
    expect(narrow.wrapWidth).toBe(Math.max(120, 420 - 32));
    expect(narrow.wrapWidth).toBe(halftimeWrapWidth(narrowL));
    // Narrower column -> banners and band both stay inside the new width.
    expect(narrow.width).toBe(420 - 16);
    expect(narrow.width).toBeLessThanOrEqual(420);
    expect(narrow.bandHeight).toBeGreaterThan(wide.bandHeight);
    // The panel bottom moves with the new content box bottom (48 + 420).
    expect(narrow.panelTop + narrow.panelHeight).toBe(48 + 420);
    // Geometry stays sane even for a very narrow canvas.
    const tiny = placeHalftimeBanner(
      { ...REAL, mainContentWidth: 100 },
      true,
      20,
    );
    expect(tiny.wrapWidth).toBe(120);
  });
});
