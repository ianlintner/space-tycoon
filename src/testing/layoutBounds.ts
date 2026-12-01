/**
 * Pure geometry helpers for the `__sft.layout.textOverflows()` QA query.
 *
 * Kept free of Phaser imports so the classification rules can be unit-tested
 * under Vitest's node environment. The caller converts Phaser display objects
 * to world-space rectangles, then uses these helpers to decide whether a text
 * object escapes its viewport or its nearest panel bounds owner.
 */

export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverflowCandidate {
  scene: string;
  text: string;
  bounds: LayoutRect;
}

export interface TextOverflow extends OverflowCandidate {
  /** Which boundary the text escaped. */
  ownerKind: "viewport" | "panel";
  /** The boundary it escaped, in scene/world coordinates. */
  ownerBounds: LayoutRect;
}

/** One pixel of slack absorbs Phaser's font-metric rounding. */
export const BOUNDS_TOLERANCE = 1;

export function rectContains(
  outer: LayoutRect,
  inner: LayoutRect,
  tolerance = BOUNDS_TOLERANCE,
): boolean {
  return (
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    inner.x + inner.width <= outer.x + outer.width + tolerance &&
    inner.y + inner.height <= outer.y + outer.height + tolerance
  );
}

export function rectContainsPoint(
  rect: LayoutRect,
  x: number,
  y: number,
): boolean {
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  );
}

/**
 * Picks the smallest bounds owner whose rectangle contains the text centre.
 * Scene-level text added directly to a panel container uses the ancestor
 * chain instead (see `textOverflowQuery.ts`); this is the documented fallback
 * for legacy code that positions panel text on the scene display list.
 */
export function nearestBoundsOwner(
  bounds: LayoutRect,
  owners: readonly LayoutRect[],
): LayoutRect | null {
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  let best: LayoutRect | null = null;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const owner of owners) {
    if (!rectContainsPoint(owner, cx, cy)) continue;
    const area = owner.width * owner.height;
    if (area < bestArea) {
      best = owner;
      bestArea = area;
    }
  }
  return best;
}

/**
 * Classifies one candidate. A panel escape wins over a viewport escape so a
 * single text object yields at most one finding with the most specific owner.
 */
export function classifyOverflow(
  candidate: OverflowCandidate,
  viewport: LayoutRect,
  owner: LayoutRect | null,
): TextOverflow | null {
  if (owner && !rectContains(owner, candidate.bounds)) {
    return { ...candidate, ownerKind: "panel", ownerBounds: owner };
  }
  if (!rectContains(viewport, candidate.bounds)) {
    return { ...candidate, ownerKind: "viewport", ownerBounds: viewport };
  }
  return null;
}
