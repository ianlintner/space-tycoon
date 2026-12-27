// Import directly from Layout.ts (not the @spacebiz/ui barrel) so this module
// stays free of Phaser — keeps it cheap to import in unit tests.
import {
  BASE_HEIGHT,
  MIN_WIDTH,
  MAX_WIDTH,
} from "../../packages/spacebiz-ui/src/Layout.ts";

export { BASE_HEIGHT, MIN_WIDTH, MAX_WIDTH };

/** A short landscape viewport (phone in landscape, or phone fullscreen) needs
 * a smaller virtual canvas: at 720 virtual px the FIT scale is ~0.54 on a
 * 390px-tall screen, which makes body text ~7px and tap targets ~26px. Using a
 * 450px virtual height lifts the scale to ~0.87, which measures ~11px body
 * text and ~42px button hit zones on an 844x390 screen. Desktop keeps the
 * regular 720px virtual height. */
export const PHONE_LANDSCAPE_MAX_CSS_HEIGHT = 540;
export const PHONE_LANDSCAPE_MAX_CSS_WIDTH = 1000;
export const PHONE_LANDSCAPE_BASE_HEIGHT = 450;

/** True for the phone-landscape branch; desktop short windows stay on the
 * regular 720px virtual height. */
function isPhoneLandscape(w: number, h: number): boolean {
  return (
    w >= h &&
    h <= PHONE_LANDSCAPE_MAX_CSS_HEIGHT &&
    w <= PHONE_LANDSCAPE_MAX_CSS_WIDTH
  );
}

/** Calculate a virtual game size for a given screen aspect ratio.
 *
 * Pure: takes explicit dimensions instead of reading `window` so the result is
 * deterministic and testable. Falls back to window.innerWidth/Height when the
 * caller doesn't pass dimensions.
 */
export function calculateGameSize(
  screenW: number = typeof window !== "undefined"
    ? window.innerWidth || 1280
    : 1280,
  screenH: number = typeof window !== "undefined"
    ? window.innerHeight || 720
    : 720,
): { width: number; height: number } {
  const safeW = screenW > 0 ? screenW : 1280;
  const safeH = screenH > 0 ? screenH : 720;
  const ratio = safeW / safeH;
  // Half-pixel quantisation keeps the virtual aspect (so FIT fills the
  // frame) while collapsing sub-pixel source changes to the same size —
  // otherwise a clamped 5120x720 and 5121x720 produce different heights.
  const roundHalf = (n: number): number => Math.round(n * 2) / 2;

  if (ratio >= 1) {
    // Landscape: fixed height, variable width. Phones get a shorter virtual
    // height so Phaser's FIT scale stays large enough to read and tap.
    const baseHeight = isPhoneLandscape(safeW, safeH)
      ? PHONE_LANDSCAPE_BASE_HEIGHT
      : BASE_HEIGHT;
    const w = Math.round(baseHeight * ratio);
    // FIT mode can only fill the container if the virtual canvas keeps the
    // container's aspect ratio. When a clamp binds, adjust the *other*
    // dimension instead of leaving it at the base height — otherwise the
    // game is letterboxed (up to 659 CSS px of unused width on 1800x430).
    const width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, w));
    return {
      width,
      height: roundHalf(width / ratio),
    };
  }
  // Portrait: fixed width at MIN_WIDTH, variable height. The 1600px cap also
  // has to scale width down, or the virtual aspect ratio changes and FIT
  // leaves a bar at the side of the frame.
  const h = Math.round(MIN_WIDTH / ratio);
  const height = Math.min(h, 1600);
  return {
    width: roundHalf(height * ratio),
    height,
  };
}
