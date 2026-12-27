/** Axis-aligned screen rect used to keep map labels from overprinting. */
export interface LabelRect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** How many slots to try above the marker, and then below it. */
const MAX_STEPS = 4;

export function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/**
 * Find a slot for an HQ badge that stays inside the map viewport and clear of
 * `obstacles` (overlay chrome and badges already placed this frame).
 *
 * The preferred slot is centred just above the marker. A marker near an edge
 * slides its badge inward. When that slot is taken the badge lifts in steps,
 * then tries below the marker. Returns null when nothing is free, and the
 * caller hides the badge; the marker itself always stays.
 */
export function placeHQBadge(opts: {
  anchorX: number;
  markerTop: number;
  markerBottom: number;
  width: number;
  height: number;
  obstacles: readonly LabelRect[];
  bounds: LabelRect;
}): LabelRect | null {
  const { anchorX, width: w, height: h, obstacles, bounds } = opts;
  if (bounds.x1 - bounds.x0 < w || bounds.y1 - bounds.y0 < h) return null;

  const x0 = Math.min(Math.max(anchorX - w / 2, bounds.x0), bounds.x1 - w);
  const step = Math.max(10, Math.round(h + 2));
  const base = Math.min(Math.max(opts.markerTop - 2, bounds.y0 + h), bounds.y1);
  const bottoms: number[] = [];
  for (let k = 0; k <= MAX_STEPS; k++) bottoms.push(base - k * step);
  for (let k = 0; k < MAX_STEPS; k++) {
    bottoms.push(opts.markerBottom + 2 + h + k * step);
  }

  for (const y1 of bottoms) {
    const rect: LabelRect = { x0, x1: x0 + w, y0: y1 - h, y1 };
    if (rect.y0 < bounds.y0 || rect.y1 > bounds.y1) continue;
    if (!obstacles.some((o) => rectsOverlap(rect, o))) return rect;
  }
  return null;
}
