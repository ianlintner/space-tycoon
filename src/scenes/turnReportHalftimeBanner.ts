/**
 * Pure geometry for the Turn Report Q5 halftime banner.
 *
 * Kept outside `TurnReportScene.ts` (which imports Phaser) so the layout
 * contract — the banner's reserved band sits between the tab strip and every
 * panel, panels start below it, and a wrapped banner grows the band with it —
 * can be unit tested without a browser canvas.
 */

/** Height of the four-tab strip at the top of the report (matches TR_TAB_H). */
export const TR_TAB_H = 30;
/** Minimum banner box height (one line of body text plus padding). */
export const HALFTIME_MIN_HEIGHT = 34;
/** Gap between the banner box and the first panel title beneath it. */
export const HALFTIME_BANNER_GAP = 8;
/** Padding inside the banner box (top + bottom) beyond the text height. */
const BANNER_VPAD = 10;
/** Horizontal inset of the banner box from the main content column. */
const BANNER_H_INSET = 16;
/** Horizontal padding of the wrapped label inside the banner box. */
const BANNER_WRAP_PAD = 32;

export interface HalftimeContentBox {
  contentTop: number;
  mainContentLeft: number;
  mainContentWidth: number;
  contentHeight: number;
}

export interface HalftimeBannerPlacement {
  /** Centre x of the banner box and label. */
  cx: number;
  /** Centre y of the banner box and label. */
  cy: number;
  /** Box width. */
  width: number;
  /** Measured banner height for this layout pass (>= HALFTIME_MIN_HEIGHT). */
  height: number;
  /** Word-wrap width for the label. */
  wrapWidth: number;
  /** Reserved band height between the tab strip and the panel row. */
  bandHeight: number;
  /** Top y of every report tab panel — below the strip and the band. */
  panelTop: number;
  /** Panel height left after the strip and the reserved band. */
  panelHeight: number;
}

/** Banner height for a rendered label height: grows when the text wraps. */
export function measureHalftimeBannerHeight(labelHeight: number): number {
  return Math.max(HALFTIME_MIN_HEIGHT, Math.ceil(labelHeight) + BANNER_VPAD);
}

/** Reserved band for the banner (box + gap); 0 when this run has no banner. */
export function halftimeBandHeight(
  hasBanner: boolean,
  bannerHeight: number,
): number {
  return hasBanner ? bannerHeight + HALFTIME_BANNER_GAP : 0;
}

/**
 * Place the banner in its reserved band and derive the panel row from it.
 *
 * `labelHeight` is the already-rendered height of the wrapped banner label for
 * the current `mainContentWidth` (the scene calls `setWordWrapWidth` and reads
 * `label.height`). When `hasBanner` is false the band collapses to 0 so runs
 * without a Q5 milestone keep their original geometry.
 */
export function placeHalftimeBanner(
  L: HalftimeContentBox,
  hasBanner: boolean,
  labelHeight = 0,
): HalftimeBannerPlacement {
  const bandTop = L.contentTop + TR_TAB_H;
  const cx = L.mainContentLeft + L.mainContentWidth / 2;
  const wrapWidth = Math.max(120, L.mainContentWidth - BANNER_WRAP_PAD);
  const height = hasBanner ? measureHalftimeBannerHeight(labelHeight) : 0;
  const bandHeight = halftimeBandHeight(hasBanner, height);
  return {
    cx,
    cy: bandTop + height / 2,
    width: L.mainContentWidth - BANNER_H_INSET,
    height,
    wrapWidth,
    bandHeight,
    panelTop: bandTop + bandHeight,
    panelHeight: L.contentHeight - TR_TAB_H - bandHeight,
  };
}
