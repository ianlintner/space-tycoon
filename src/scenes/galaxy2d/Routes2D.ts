import * as Phaser from "phaser";
import { getCargoColor } from "@rogue-universe/shared";
import type { RouteTrafficVisual } from "../../game/routes/RouteManager.ts";
import { getCompanyColor } from "./companyColors.ts";
import type { Mat4 } from "./Camera3D.ts";
import { Curve3 } from "./Curve3.ts";
import { projectToScreenDesignInto } from "./projection.ts";
import type { Vec3, ViewportRect } from "./types.ts";

export type RouteViewMode = "default" | "cargo" | "political";

const ROUTE_PLAYER_COLOR = 0xffd178;
const ROUTE_PLAYER_OPACITY = 0.9;
const ROUTE_AI_OPACITY = 0.72;
const ROUTE_GHOST_OPACITY_FACTOR = 0.18;
const ROUTE_PLAYER_WIDTH = 2.4;
const ROUTE_AI_WIDTH = 1.8;
const ROUTE_LINE_WIDTH = 1.6;
const ROUTE_FULL_DEPTH = 400;
const ROUTE_GHOST_DEPTH = 350;
// Same y-lift as GalaxyView3D so route lines visually sit above hyperlanes.
const ROUTE_Y_OFFSET = 0.15;

export interface RouteStyle {
  color: number;
  width: number;
  opacity: number;
  /** Rival networks are drawn as dashes; the player's is a solid line. */
  dashed: boolean;
}

/**
 * Pure style resolver — shared by the renderer and unit tests so the map
 * legend and route lines can never disagree.
 */
export function resolveRouteStyle(
  ownerId: string,
  viewMode: RouteViewMode,
  cargoType: string | null | undefined,
  companyColors?: Map<string, number>,
): RouteStyle {
  const isPlayer = ownerId === "player";
  let color: number;
  if (viewMode === "cargo" && cargoType) {
    color = getCargoColor(cargoType);
  } else if (viewMode === "political") {
    color = companyColors?.get(ownerId) ?? getCompanyColor(ownerId);
  } else {
    color = isPlayer ? ROUTE_PLAYER_COLOR : getCompanyColor(ownerId);
  }
  return {
    color,
    width:
      viewMode === "default" && isPlayer
        ? ROUTE_PLAYER_WIDTH
        : viewMode === "default"
          ? ROUTE_AI_WIDTH
          : ROUTE_LINE_WIDTH,
    opacity: isPlayer ? ROUTE_PLAYER_OPACITY : ROUTE_AI_OPACITY,
    dashed: viewMode === "default" && !isPlayer,
  };
}

/**
 * Split a curve segment into alternating on/off dashes. Player routes pass
 * through unchanged (solid); rivals get an on/off pattern keyed to their
 * segment index so every company's network reads as a distinct dashed line.
 */
export function segmentRoute(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  dashed: boolean,
  segmentIndex: number,
): Array<[number, number, number, number]> {
  if (!dashed) return [[ax, ay, bx, by]];
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (length < 0.001) return [[ax, ay, bx, by]];
  const dashCount = Math.max(1, Math.round(length / 7));
  const step = 1 / dashCount;
  const out: Array<[number, number, number, number]> = [];
  for (let i = 0; i < dashCount; i++) {
    if ((i + segmentIndex) % 2 !== 0) continue;
    const t0 = i * step;
    const t1 = Math.min(1, t0 + step * 0.62);
    out.push([ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1]);
  }
  return out;
}

/** Ghosting factor for non-selected companies. */
export function routeGhostOpacity(opacity: number, ghosted: boolean): number {
  return ghosted ? opacity * ROUTE_GHOST_OPACITY_FACTOR : opacity;
}

interface RouteSegment2D {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  ownerIdx: number;
  cargoType: string | null | undefined;
  index: number;
}

export class Routes2D {
  private readonly scene: Phaser.Scene;
  private readonly container: Phaser.GameObjects.Container;
  private readonly systemPositions: Map<string, Vec3>;

  private routesFullGfx: Phaser.GameObjects.Graphics | null = null;
  private routesGhostGfx: Phaser.GameObjects.Graphics | null = null;
  private readonly routeCurves = new Map<string, Curve3>();
  private readonly routeOwners: string[] = [];
  private routeSegments: RouteSegment2D[] = [];
  private companyFilter: string | null = null;
  private viewMode: RouteViewMode = "default";
  private ownerColors = new Map<string, number>();

  private readonly scratchA: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly scratchB: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(
    scene: Phaser.Scene,
    container: Phaser.GameObjects.Container,
    systemPositions: Map<string, Vec3>,
  ) {
    this.scene = scene;
    this.container = container;
    this.systemPositions = systemPositions;
  }

  set(visuals: RouteTrafficVisual[]): void {
    this.ensureGraphics();
    this.routeCurves.clear();
    this.routeOwners.length = 0;
    this.routeSegments.length = 0;

    for (const visual of visuals) {
      const path = visual.pathSystemIds;
      if (path.length < 2) continue;

      const controlPoints: Vec3[] = [];
      for (const id of path) {
        const pos = this.systemPositions.get(id);
        if (!pos) continue;
        controlPoints.push({ x: pos.x, y: pos.y + ROUTE_Y_OFFSET, z: pos.z });
      }
      if (controlPoints.length < 2) continue;

      const curve = new Curve3(controlPoints);
      this.routeCurves.set(visual.routeId, curve);

      const ownerIdx = this.routeOwners.length;
      this.routeOwners.push(visual.ownerId);
      const pts = curve.getPoints();
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        this.routeSegments.push({
          ax: a.x,
          ay: a.y,
          az: a.z,
          bx: b.x,
          by: b.y,
          bz: b.z,
          ownerIdx,
          cargoType: visual.cargoType,
          index: i - 1,
        });
      }
    }
  }

  render(viewProj: Mat4, viewport: ViewportRect): void {
    if (!this.routesFullGfx || !this.routesGhostGfx) return;

    this.routesFullGfx.clear();
    this.routesGhostGfx.clear();
    if (this.routeSegments.length === 0) return;

    const filter = this.companyFilter;
    let lastGfx: Phaser.GameObjects.Graphics | null = null;
    let lastColor = -1;
    let lastWidth = -1;
    let lastOpacity = -1;

    for (const seg of this.routeSegments) {
      this.scratchA.x = seg.ax;
      this.scratchA.y = seg.ay;
      this.scratchA.z = seg.az;
      const a = projectToScreenDesignInto(
        this.scratchB,
        this.scratchA,
        viewProj,
        viewport,
      );
      if (!a.visible) continue;
      const ax = a.x;
      const ay = a.y;

      this.scratchA.x = seg.bx;
      this.scratchA.y = seg.by;
      this.scratchA.z = seg.bz;
      const b = projectToScreenDesignInto(
        this.scratchB,
        this.scratchA,
        viewProj,
        viewport,
      );
      if (!b.visible) continue;

      const owner = this.routeOwners[seg.ownerIdx];
      const style = resolveRouteStyle(
        owner,
        this.viewMode,
        seg.cargoType,
        this.ownerColors,
      );
      const ghosted = filter !== null && owner !== filter;
      const opacity = routeGhostOpacity(style.opacity, ghosted);
      const gfx = ghosted ? this.routesGhostGfx : this.routesFullGfx;

      if (
        gfx !== lastGfx ||
        style.color !== lastColor ||
        style.width !== lastWidth ||
        opacity !== lastOpacity
      ) {
        gfx.lineStyle(style.width, style.color, opacity);
        lastGfx = gfx;
        lastColor = style.color;
        lastWidth = style.width;
        lastOpacity = opacity;
      }
      for (const [x0, y0, x1, y1] of segmentRoute(
        ax,
        ay,
        b.x,
        b.y,
        style.dashed,
        seg.index,
      )) {
        gfx.lineBetween(x0, y0, x1, y1);
      }
    }
  }

  setCompanyFilter(id: string | null): void {
    this.companyFilter = id;
  }

  getCompanyFilter(): string | null {
    return this.companyFilter;
  }

  setViewMode(mode: RouteViewMode): void {
    this.viewMode = mode;
  }

  setOwnerColors(map: Map<string, number>): void {
    this.ownerColors = map;
  }

  /**
   * Clear all drawn route geometry without destroying the underlying
   * Graphics objects. Used when entering system-view mode to hide all
   * galaxy-scale routes; the next `render()` call repopulates them.
   */
  clear(): void {
    this.routesFullGfx?.clear();
    this.routesGhostGfx?.clear();
  }

  getCurve(routeId: string): Curve3 | null {
    return this.routeCurves.get(routeId) ?? null;
  }

  destroy(): void {
    if (this.routesFullGfx) {
      this.routesFullGfx.destroy();
      this.routesFullGfx = null;
    }
    if (this.routesGhostGfx) {
      this.routesGhostGfx.destroy();
      this.routesGhostGfx = null;
    }
    this.routeCurves.clear();
    this.routeOwners.length = 0;
    this.routeSegments.length = 0;
  }

  private ensureGraphics(): void {
    if (!this.routesFullGfx) {
      this.routesFullGfx = this.scene.add.graphics();
      this.routesFullGfx.setDepth(ROUTE_FULL_DEPTH);
      this.container.add(this.routesFullGfx);
    }
    if (!this.routesGhostGfx) {
      this.routesGhostGfx = this.scene.add.graphics();
      this.routesGhostGfx.setDepth(ROUTE_GHOST_DEPTH);
      this.container.add(this.routesGhostGfx);
    }
  }
}
