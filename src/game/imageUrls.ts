/**
 * Image URL selection for Phaser's `load.image`.
 *
 * Phaser interprets a URL array as `[image, normalMap]` — it downloads BOTH
 * files and uses the second as a normal map. Passing `[webp, png]` therefore
 * doubles every download and is not a format fallback. Pick a single URL
 * instead, using WebP where the browser supports it (all Phaser targets).
 */

import type * as Phaser from "phaser";

const WEBP_SUPPORTED = (() => {
  if (typeof document === "undefined") return false;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  return canvas.toDataURL("image/webp").startsWith("data:image/webp");
})();

/** Pick one URL from a [webp, png] pair — never hand Phaser both. */
export function pickImageUrl(urls: readonly [string, string]): string {
  return WEBP_SUPPORTED ? urls[0] : urls[1];
}

/** Load a single image texture, choosing WebP when available. */
export function loadImageAsset(
  scene: Phaser.Scene,
  key: string,
  urls: readonly [string, string],
): void {
  scene.load.image(key, pickImageUrl(urls));
}
