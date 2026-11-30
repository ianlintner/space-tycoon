import type * as Phaser from "phaser";

/**
 * Opt-in metadata for the `__sft.layout.textOverflows()` QA query.
 *
 * Panels mark themselves as bounds owners with their *declared* width/height.
 * `Container.getBounds()` is deliberately not used: it grows to include any
 * overflowing child, which would hide the very defect the query detects.
 *
 * Metadata is stored as plain properties, not via Phaser's DataManager, so the
 * helpers also work with lightweight unit-test doubles.
 */
const OWNER_FLAG = "sftBoundsOwner";
const OWNER_WIDTH = "sftBoundsOwnerWidth";
const OWNER_HEIGHT = "sftBoundsOwnerHeight";
const OVERFLOW_OPT_OUT = "sftAllowTextOverflow";

type WithBoundsMeta = Record<string, unknown>;

export interface BoundsOwnerSize {
  width: number;
  height: number;
}

export function markBoundsOwner(
  container: Phaser.GameObjects.Container,
  width: number,
  height: number,
): void {
  const meta = container as unknown as WithBoundsMeta;
  meta[OWNER_FLAG] = true;
  meta[OWNER_WIDTH] = width;
  meta[OWNER_HEIGHT] = height;
}

export function updateBoundsOwnerSize(
  container: Phaser.GameObjects.Container,
  width: number,
  height: number,
): void {
  if (!isBoundsOwner(container)) return;
  const meta = container as unknown as WithBoundsMeta;
  meta[OWNER_WIDTH] = width;
  meta[OWNER_HEIGHT] = height;
}

export function isBoundsOwner(
  container: Phaser.GameObjects.Container,
): boolean {
  return (container as unknown as WithBoundsMeta)[OWNER_FLAG] === true;
}

export function getBoundsOwnerSize(
  container: Phaser.GameObjects.Container,
): BoundsOwnerSize | null {
  if (!isBoundsOwner(container)) return null;
  const meta = container as unknown as WithBoundsMeta;
  return {
    width: Number(meta[OWNER_WIDTH]),
    height: Number(meta[OWNER_HEIGHT]),
  };
}

/**
 * Marks a text object as intentionally scrolling/masked. Opt-out is never
 * implicit: callers must state why in their code comment.
 */
export function allowTextOverflow(text: Phaser.GameObjects.Text): void {
  (text as unknown as WithBoundsMeta)[OVERFLOW_OPT_OUT] = true;
}

export function isTextOverflowAllowed(
  obj: Phaser.GameObjects.GameObject,
): boolean {
  return (obj as unknown as WithBoundsMeta)[OVERFLOW_OPT_OUT] === true;
}
