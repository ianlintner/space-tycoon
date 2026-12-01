import type { Technology } from "../data/types.ts";

/**
 * Tech-graph node placement.
 *
 * Techs carry a polar `{angle, radius}` skeleton (ring units). Several chains
 * share angles (the fleet hull lines sit on the Diplomacy spoke) so the raw
 * polar positions stack node cards on top of each other. `layoutTechNodes`
 * keeps the skeleton and then pushes overlapping cards apart along the axis
 * of least penetration until none touch (deterministic; the hub stays put).
 */

export const RING_SPACING = 150;
export const TECH_NODE_W = 100;
export const TECH_NODE_H = 80;
/** Minimum clear space between two node cards. */
export const TECH_NODE_GUTTER = 10;

export interface TechNodePoint {
  x: number;
  y: number;
}

const MAX_PASSES = 4000;

export function layoutTechNodes(
  techs: readonly Pick<Technology, "id" | "position">[],
  opts: { gutter?: number; ringSpacing?: number } = {},
): Map<string, TechNodePoint> {
  const gutter = opts.gutter ?? TECH_NODE_GUTTER;
  const ring = opts.ringSpacing ?? RING_SPACING;
  const minDx = TECH_NODE_W + gutter;
  const minDy = TECH_NODE_H + gutter;

  const pts = techs.map((t) => {
    const rad = (t.position.angle * Math.PI) / 180;
    return {
      id: t.id,
      x: Math.cos(rad) * t.position.radius * ring,
      y: Math.sin(rad) * t.position.radius * ring,
      fixed: t.position.radius === 0,
    };
  });

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let moved = false;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i];
        const b = pts[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const ox = minDx - Math.abs(dx);
        const oy = minDy - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        // Coincident nodes: separate along a deterministic diagonal.
        if (dx === 0 && dy === 0) {
          dx = 1;
          dy = ((i + j) % 2 === 0 ? 1 : -1) * 0.5;
        }
        const aShare = a.fixed ? 0 : b.fixed ? 1 : 0.5;
        const bShare = 1 - aShare;
        // Push along the cheaper axis, with a hair of slack so float error
        // never leaves a pair exactly touching.
        if (ox < oy) {
          const push = ox + 0.01;
          const dir = dx >= 0 ? 1 : -1;
          a.x -= dir * push * aShare;
          b.x += dir * push * bShare;
        } else {
          const push = oy + 0.01;
          const dir = dy >= 0 ? 1 : -1;
          a.y -= dir * push * aShare;
          b.y += dir * push * bShare;
        }
      }
    }
    if (!moved) break;
  }

  return new Map(pts.map((p) => [p.id, { x: p.x, y: p.y }]));
}
