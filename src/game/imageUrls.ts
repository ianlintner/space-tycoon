/**
 * Image URL selection for Phaser's `load.image`.
 *
 * Phaser interprets a URL array as `[image, normalMap]` — it downloads BOTH
 * files and uses the second as a normal map. Passing `[webp, png]` therefore
 * doubles every download and is not a format fallback. Pick a single URL
 * instead: the WebP artefact.
 *
 * Why not "detect WebP support"? The classic probe (`canvas.toDataURL` with
 * the `image/webp` MIME) tests ENCODING, not decoding. WebKit (Safari and iOS
 * WebViews) decodes WebP fine but answers with a PNG data URL, so an
 * encode-based check picks the PNG for every image and blows the 8 MiB budget
 * on iPhone (the six planet portrait PNGs alone are ~12.9 MB). Every target
 * browser that can run Phaser 4 decodes WebP, so the single URL is the WebP.
 * PNGs stay in `public/` as a source artefact and manual fallback, and
 * `pickImageUrl` accepts an explicit capability flag for callers that have a
 * real decode check.
 */

import type * as Phaser from "phaser";

/** Pick one URL from a [webp, png] pair — never hand Phaser both. */
export function pickImageUrl(
  urls: readonly [string, string],
  supportsWebp = true,
): string {
  return supportsWebp ? urls[0] : urls[1];
}

/**
 * Queue a single image texture for the current scene's load pass.
 *
 * `supportsWebp` defaults to true; pass false (or a runtime decode-support
 * check) when the caller knows better — e.g. in a test that asserts the PNG
 * fallback is still reachable.
 */
export function loadImageAsset(
  scene: Phaser.Scene,
  key: string,
  urls: readonly [string, string],
  supportsWebp = true,
): void {
  scene.load.image(key, pickImageUrl(urls, supportsWebp));
}
