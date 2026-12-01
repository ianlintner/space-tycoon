import { describe, expect, it } from "vitest";
import { TECH_GRAPH } from "../../data/constants.ts";
import {
  TECH_NODE_GUTTER,
  TECH_NODE_H,
  TECH_NODE_W,
  layoutTechNodes,
} from "../techGraphLayout.ts";

describe("tech graph layout", () => {
  it("never lets two node cards overlap (cards keep a gutter)", () => {
    const pos = layoutTechNodes(TECH_GRAPH);
    const overlaps: string[] = [];
    for (let i = 0; i < TECH_GRAPH.length; i++) {
      for (let j = i + 1; j < TECH_GRAPH.length; j++) {
        const a = pos.get(TECH_GRAPH[i].id)!;
        const b = pos.get(TECH_GRAPH[j].id)!;
        const dx = Math.abs(a.x - b.x);
        const dy = Math.abs(a.y - b.y);
        if (
          dx < TECH_NODE_W + TECH_NODE_GUTTER - 0.5 &&
          dy < TECH_NODE_H + TECH_NODE_GUTTER - 0.5
        ) {
          overlaps.push(
            `${TECH_GRAPH[i].name} × ${TECH_GRAPH[j].name} (dx=${dx.toFixed(0)}, dy=${dy.toFixed(0)})`,
          );
        }
      }
    }
    expect(overlaps).toEqual([]);
  });

  it("is deterministic and keeps the hub at the origin", () => {
    const a = layoutTechNodes(TECH_GRAPH);
    const b = layoutTechNodes(TECH_GRAPH);
    expect([...a.entries()]).toEqual([...b.entries()]);
    expect(a.get("fuel_efficiency_1")).toEqual({ x: 0, y: 0 });
  });

  it("covers every tech", () => {
    expect(layoutTechNodes(TECH_GRAPH).size).toBe(TECH_GRAPH.length);
  });
});
