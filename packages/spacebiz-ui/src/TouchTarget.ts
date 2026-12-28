import { getLayout } from "./Layout.ts";

/**
 * Finger-sized interactive targets for a phone held sideways.
 *
 * A touch target is measured in *CSS* pixels, not virtual game pixels: the
 * same 58 virtual px zone is ~44 CSS px at 750x342 (FIT scale 0.76) but only
 * ~35 CSS px at 568x320 (scale 0.59). So the minimum virtual size is derived
 * from the live viewport instead of being a fixed constant.
 *
 * Phaser's FIT scale fits the canvas into the CSS viewport while keeping the
 * virtual aspect ratio, so `gameHeight / window.innerHeight` is the exact
 * virtual-to-CSS ratio. When there is no window (unit tests, SSR) the ratio
 * is derived from the layout's own dimensions, which gives the same answer
 * for the 750x342 reference phone.
 */

/** Minimum interactive dimension in CSS pixels (iOS HIG / Material). */
export const PHONE_TOUCH_CSS_PX = 44;

/**
 * Short virtual canvases (phone landscape) get the larger targets.
 * The phone branch of calculateGameSize() produces 450 virtual px at
 * 750x342 / 844x390, but the MIN_WIDTH clamp at 568x320 pins the width to
 * 960 and derives a 541px height — so the cutoff must sit above 541.
 * Desktop always lands on the 720px BASE_HEIGHT.
 */
export const SHORT_LAYOUT_MAX_HEIGHT = 600;

interface CssViewport {
  width: number;
  height: number;
  /** False when falling back to the layout dims (no live window). */
  live: boolean;
}

function cssViewport(gameWidth: number, gameHeight: number): CssViewport {
  if (typeof window !== "undefined") {
    const w = window.innerWidth || 0;
    const h = window.innerHeight || 0;
    if (w > 0 && h > 0) return { width: w, height: h, live: true };
  }
  return { width: gameWidth, height: gameHeight, live: false };
}

/** True while the virtual canvas is the short phone-landscape layout. */
export function isTouchLayout(gameHeight = getLayout().gameHeight): boolean {
  return gameHeight <= SHORT_LAYOUT_MAX_HEIGHT;
}

/**
 * Virtual game pixels per CSS pixel. FIT scale is
 * min(cssW/virtW, cssH/virtH); the app keeps the canvas fully fitted, and the
 * residual 1-2px letterbox rounding is negligible, so the height ratio is
 * exact for the reference viewports (750x342 -> 450/342 = 1.316).
 *
 * `cssWidth`/`cssHeight` default to the live CSS viewport (or the game's own
 * dimensions when there is no window) and can be passed explicitly in tests.
 */
export function virtualPerCssPx(
  gameWidth = getLayout().gameWidth,
  gameHeight = getLayout().gameHeight,
  cssWidth?: number,
  cssHeight?: number,
): number {
  if (!isTouchLayout(gameHeight)) return 1;
  const vp = cssViewport(gameWidth, gameHeight);
  const cssW = cssWidth ?? vp.width;
  const cssH = cssHeight ?? vp.height;
  const scale = Math.min(cssW / gameWidth, cssH / gameHeight);
  if (!(scale > 0)) return 1;
  return 1 / scale;
}

/** Minimum finger-sized target in virtual pixels for the current viewport. */
export function touchMinPx(
  gameWidth = getLayout().gameWidth,
  gameHeight = getLayout().gameHeight,
  cssWidth?: number,
  cssHeight?: number,
): number {
  if (!isTouchLayout(gameHeight)) return 0;
  // Round up so the CSS result is never a fraction under 44.
  return Math.ceil(
    PHONE_TOUCH_CSS_PX *
      virtualPerCssPx(gameWidth, gameHeight, cssWidth, cssHeight),
  );
}

/** Grow a widget's hit zone to a finger-sized minimum on phone layouts. */
export function touchSize(size: number): number {
  const L = getLayout();
  if (!isTouchLayout(L.gameHeight)) return size;
  return Math.max(size, touchMinPx(L.gameWidth, L.gameHeight));
}
