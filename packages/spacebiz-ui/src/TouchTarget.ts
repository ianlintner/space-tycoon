import { getLayout } from "./Layout.ts";

/**
 * Minimum interactive size in virtual game pixels for a phone in landscape.
 *
 * At 750x342 CSS px the game uses a 450px-tall virtual canvas, so Phaser's
 * FIT scale is 342/450 = 0.76. A 58px virtual target therefore measures
 * ~44 CSS px — the touch target size used by the mobile platform guidelines.
 * Desktop layouts keep their authored sizes; only the short (phone-landscape)
 * virtual canvas gets the enlarged hit zones. Visual art is unchanged.
 */
export const PHONE_TOUCH_SIZE = 58;

/** True while the virtual canvas is the short phone-landscape layout. */
export function isTouchLayout(): boolean {
  return getLayout().gameHeight <= 520;
}

/** Grow a widget's hit zone to a finger-sized minimum on phone layouts. */
export function touchSize(size: number): number {
  return isTouchLayout() ? Math.max(size, PHONE_TOUCH_SIZE) : size;
}
