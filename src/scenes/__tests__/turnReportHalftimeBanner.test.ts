import { describe, it, expect } from "vitest";
import {
  HALFTIME_BANNER_GAP,
  HALFTIME_MIN_HEIGHT,
  TR_TAB_H,
  measureHalftimeBannerHeight,
  placeHalftimeBanner,
} from "../turnReportHalftimeBanner.ts";

// Shape of the layout slice the report passes (see getLayout()).
const L = {
  contentTop: 80,
  mainContentLeft: 250,
  mainContentWidth: 900,
  contentHeight: 580,
};

describe("halftime banner geometry", () => {
  it("collapses the reserved band when there is no banner", () => {
    const placed = placeHalftimeBanner(L, false);
    expect(placed.bandHeight).toBe(0);
    expect(placed.height).toBe(0);
    // Panels start right below the tab strip, exactly as before the banner.
    expect(placed.panelTop).toBe(L.contentTop + TR_TAB_H);
    expect(placed.panelHeight).toBe(L.contentHeight - TR_TAB_H);
  });

  it("starts every panel below the reserved banner band", () => {
    const placed = placeHalftimeBanner(L, true, 20);
    const bandTop = L.contentTop + TR_TAB_H;
    // The banner box occupies [bandTop, bandTop + height]; the panel row must
    // start below the box AND below the gap that separates it from the first
    // panel title, so the two never overlap.
    expect(placed.panelTop).toBeGreaterThanOrEqual(bandTop + placed.height);
    expect(placed.panelTop).toBe(bandTop + placed.height + HALFTIME_BANNER_GAP);
    // The banner centre sits inside its own box.
    expect(placed.cy).toBe(bandTop + placed.height / 2);
    // Panels shrink by exactly the band they yielded.
    expect(placed.panelHeight).toBe(
      L.contentHeight - TR_TAB_H - placed.bandHeight,
    );
  });

  it("grows the banner (and the band) when the wrapped text is taller", () => {
    const oneLine = placeHalftimeBanner(L, true, 20);
    const wrapped = placeHalftimeBanner(L, true, 60);
    expect(oneLine.height).toBe(HALFTIME_MIN_HEIGHT);
    expect(wrapped.height).toBeGreaterThan(oneLine.height);
    expect(wrapped.bandHeight).toBeGreaterThan(oneLine.bandHeight);
    // The taller banner pushes the panels further down and shrinks them.
    expect(wrapped.panelTop).toBeGreaterThan(oneLine.panelTop);
    expect(wrapped.panelHeight).toBeLessThan(oneLine.panelHeight);
  });

  it("never drops below the minimum height for an empty label", () => {
    expect(measureHalftimeBannerHeight(0)).toBe(HALFTIME_MIN_HEIGHT);
    expect(placeHalftimeBanner(L, true, 0).height).toBe(HALFTIME_MIN_HEIGHT);
  });

  it("re-wraps to the narrower width on resize and reserves a taller band", () => {
    const wide = placeHalftimeBanner(L, true, 20);
    const narrow = placeHalftimeBanner(
      { ...L, mainContentWidth: 420, contentHeight: 420 },
      true,
      60,
    );
    expect(narrow.wrapWidth).toBeLessThan(wide.wrapWidth);
    expect(narrow.wrapWidth).toBe(Math.max(120, 420 - 32));
    // Narrower column -> banners and band both stay inside the new width.
    expect(narrow.width).toBe(420 - 16);
    expect(narrow.width).toBeLessThanOrEqual(420);
    expect(narrow.bandHeight).toBeGreaterThan(wide.bandHeight);
    // Geometry stays sane even for a very narrow canvas.
    const tiny = placeHalftimeBanner({ ...L, mainContentWidth: 100 }, true, 20);
    expect(tiny.wrapWidth).toBe(120);
  });
});
