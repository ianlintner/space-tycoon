/**
 * Visual treatment for the empire names painted over the 2D galaxy map.
 * Kept as a pure module so legibility is unit-testable without a Phaser game.
 */
const LIGHTEN_TOWARD_WHITE = 0.68;

/** Bright, near-opaque fill so names read against the dark starfield. */
export const EMPIRE_LABEL_ALPHA = 0.92;
export const EMPIRE_LABEL_STROKE = "#06101c";
export const EMPIRE_LABEL_STROKE_WIDTH = 2;

/** Lighten an empire's palette colour without changing its hue. */
export function empireLabelFill(color: number): string {
  const channels = [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
  const lifted = channels.map((c) =>
    Math.round(c + (255 - c) * LIGHTEN_TOWARD_WHITE),
  );
  return `#${lifted.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
