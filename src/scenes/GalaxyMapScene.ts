import * as Phaser from "phaser";
import { resolveHQMarkers, buildHQMarkersKey } from "./galaxy2d/hqMarkers.ts";
import { buildCompanyLegendKey } from "./companyLegendKey.ts";
import { rankCompanies } from "../game/scoring/ScoreCalculator.ts";
import { getCompanyColor } from "./galaxy2d/companyColors.ts";
import { gameStore } from "../data/GameStore.ts";
import {
  getTheme,
  colorToString,
  Label,
  Tooltip,
  AutocompleteInput,
  getLayout,
  attachReflowHandler,
  GalaxySidebarPanel,
  SceneUiDirector,
} from "../ui/index.ts";
import type { GalaxySidebarData } from "../ui/index.ts";
import { openRouteBuilder } from "../ui/RouteBuilderPanel.ts";
import { MapLayerToolbar } from "../ui/MapLayerToolbar.ts";
import { mapLayerController } from "../game/map/MapLayerController.ts";
import type { LayerId } from "../game/map/MapLayerRegistry.ts";
import { generateEmpireFlags } from "@rogue-universe/shared";
import { getAudioDirector } from "../audio/AudioDirector.ts";
import { fillChamferedRect, strokeChamferedRect } from "@spacebiz/ui";
import { isEmpireAccessible } from "../game/empire/EmpireAccessManager.ts";
import {
  buildGalaxyRouteTrafficVisuals,
  buildGalaxyRouteTrafficStateKey,
  getAvailableRouteSlots,
  getUsedRouteSlots,
  getAvailableLocalRouteSlots,
  getUsedLocalRouteSlots,
  getAvailableGalacticRouteSlots,
  getUsedGalacticRouteSlots,
} from "../game/routes/RouteManager.ts";
import type { RouteTrafficVisual } from "../game/routes/RouteManager.ts";
import { setActiveGalaxyView } from "./galaxy2d/ActiveGalaxyView.ts";
import { GalaxyView2D } from "./galaxy2d/GalaxyView2D.ts";
import type { HQMarker3D } from "./galaxy2d/GalaxyView2D.ts";
import type { ProjectedScreen, Vec3 } from "./galaxy2d/types.ts";

import type { Empire, GameState, StarSystem } from "../data/types.ts";
import type { GameHUDScene } from "./GameHUDScene.ts";

interface SystemMarker {
  system: StarSystem;
  hitbox: Phaser.GameObjects.Zone;
  accessible: boolean;
}

interface LayerToggleButton {
  bg: Phaser.GameObjects.Rectangle;
  label: Phaser.GameObjects.Text;
  hit: Phaser.GameObjects.Zone;
  width: number;
}

const VIZ_TOP_STRIP = 40;
const VIZ_BOTTOM_STRIP = 40; // company filter row height
const TOGGLE_FILTER_WIDTH = 220;

export class GalaxyMapScene extends Phaser.Scene {
  private view3D: GalaxyView2D | null = null;
  private vizRect = { x: 0, y: 0, w: 0, h: 0 };
  private systemMarkers: SystemMarker[] = [];
  private empireInfoCard: Phaser.GameObjects.Container | null = null;
  private routeTrafficStateKey: string | null = null;

  private showSystemNames = true;
  // Cycle through: null (all) → "player" → each AI company id → null …
  // Routes/ships not matching the filter are ghosted; full hide is via the
  // ship layer toggle.
  private companyFilter: string | null = null;
  private pendingFilterCompanyId: string | null = null;
  private companyFilterCycle: (string | null)[] = [null];
  private companyFilterButton: LayerToggleButton | null = null;
  /** Refresher for the bottom filter button (label text + styling). */
  private refreshCompanyFilterButton: (() => void) | null = null;
  private lastLegendKey: string | null = null;
  private mapViewMode: "default" | "cargo" | "political" = "default";
  private viewModeButtons: LayerToggleButton[] = [];
  private toolbar: MapLayerToolbar | null = null;
  private sidebar: GalaxySidebarPanel | null = null;

  // ── Route-builder selection mode ──────────────────────────────────────────
  private ui!: SceneUiDirector;
  private routeOriginSystemId: string | null = null;
  private holdTimerEvent: Phaser.Time.TimerEvent | null = null;
  private holdFired = false;

  // ── Keyboard pan (WASD + arrow keys) ─────────────────────────────────────
  private panKeys: Phaser.Types.Input.Keyboard.CursorKeys | null = null;
  private panKeysWASD: Record<string, Phaser.Input.Keyboard.Key> | null = null;

  // ── Navigation autocomplete (top-strip, centred) ──────────────────────────
  // Substring-matches system names so the player can jump to any one of
  // ~280 systems without scrolling a giant dropdown.
  private navDropdown: AutocompleteInput | null = null;

  // ── Scene-level tooltip (shared by system/empire markers) ─────────────────
  private mapTooltip: Tooltip | null = null;

  // ── Reflow-tracked overlay chrome ─────────────────────────────────────────
  // Cached so relayout() can reposition without rebuilding the world.
  private hudBackdropLeft: Phaser.GameObjects.Rectangle | null = null;
  private hudBackdropRight: Phaser.GameObjects.Rectangle | null = null;
  private hudTitleLabel: Label | null = null;
  private hudSlotsLabel: Label | null = null;
  private hudHintText: Phaser.GameObjects.Text | null = null;

  // Last state slices used to drive the 3D scene. Reference-compared so we
  // only rebuild Three.js geometry when the visual contents of the galaxy
  // actually change — not on every cash or tech tick.
  private lastSystemsRef: GameState["galaxy"]["systems"] | null = null;
  private lastEmpiresRef: GameState["galaxy"]["empires"] | null = null;
  private lastHyperlanesRef: GameState["hyperlanes"] | null = null;
  private lastBorderPortsRef: GameState["borderPorts"] | null = null;
  private lastHqMarkerKey: string | null = null;

  constructor() {
    super({ key: "GalaxyMapScene" });
  }

  init(data?: { filterCompanyId?: string | null }): void {
    this.pendingFilterCompanyId =
      typeof data?.filterCompanyId === "string" ? data.filterCompanyId : null;
  }

  create(): void {
    const L = getLayout();
    const theme = getTheme();
    const state = gameStore.getState();
    const { systems, empires } = state.galaxy;

    this.ui = new SceneUiDirector(this);

    // Pre-generate empire flag textures so we can use them in 2D overlays.
    generateEmpireFlags(this, empires, state.seed);

    // Carve a 3D viewport out of the main content area, leaving strips at
    // top (HUD: title, slot count) and bottom (company filter) for 2D Phaser
    // chrome. The left sidebar slot becomes the galaxy info panel.
    this.vizRect = this.computeVizRect(L);

    this.view3D = new GalaxyView2D({
      scene: this,
      designWidth: L.gameWidth,
      designHeight: L.gameHeight,
    });
    setActiveGalaxyView(this.view3D);
    this.view3D.setViewport(this.vizRect);
    this.view3D.setGalaxy(
      systems,
      state.hyperlanes ?? [],
      state.borderPorts ?? [],
      empires,
    );
    this.view3D.setPlanets(state.galaxy.planets);
    this.view3D.setAccessibleEmpireIds(
      empires.filter((e) => isEmpireAccessible(e.id, state)).map((e) => e.id),
    );

    // Planet hover → tooltip, planet click → open route builder for that planet.
    this.view3D.setPlanetHoverHandler((planetId) =>
      this.showPlanetTooltip(planetId),
    );
    this.view3D.setPlanetClickHandler((planetId) =>
      this.openRouteBuilderForPlanet(planetId),
    );
    this.view3D.setStationHoverHandler((hovered) => {
      if (hovered) this.showStationTooltip();
      else this.mapTooltip?.hide();
    });
    this.view3D.setStationClickHandler(() => {
      this.mapTooltip?.hide();
      (this.scene.get("GameHUDScene") as GameHUDScene).switchContentScene(
        "StationBuilderScene",
      );
    });

    // Hyperlane gate click → fast pan to the connected system at the same zoom.
    this.view3D.setHyperGateClickHandler((connectedSystemId) => {
      this.view3D?.flyToSystem(connectedSystemId, { durationMs: 350 });
    });
    const initialVisuals = buildGalaxyRouteTrafficVisuals(state);
    this.view3D.setRoutes(initialVisuals);
    this.routeTrafficStateKey = buildGalaxyRouteTrafficStateKey(state);

    this.lastSystemsRef = systems;
    this.lastEmpiresRef = empires;
    this.lastHyperlanesRef = state.hyperlanes ?? null;
    this.lastBorderPortsRef = state.borderPorts ?? null;
    this.lastHqMarkerKey = buildHQMarkersKey(state);
    this.lastLegendKey = buildCompanyLegendKey(state);

    // Create the shared tooltip before building markers so attachments work.
    this.mapTooltip = new Tooltip(this, { showDelay: 400, maxWidth: 280 });
    this.mapTooltip.setDepth(2000);

    this.buildSystemMarkers(state);
    this.buildHQMarkers(state);
    this.rebuildTrafficShips(state, initialVisuals);
    this.installCameraInput();
    this.installInfoCardDismiss();

    // Start the camera zoomed in on the player's homeworld system.
    const homeworldPlanet = state.galaxy.planets.find(
      (p) => p.id === state.homeworldPlanetId,
    );
    if (homeworldPlanet) {
      this.view3D.focusOnSystem(homeworldPlanet.systemId, true);
    }

    // ── HUD overlay (top-of-content strip) ─────────────────────────────────
    this.buildHud(state, theme, L);
    this.buildSidebar(state, L);
    this.buildLayerToggleRow(state, theme, L);
    this.toolbar = new MapLayerToolbar(this);
    this.toolbar.reposition(L);
    this.syncLabelAvoidance();
    this.installLayerController();

    attachReflowHandler(this, () => this.relayout());

    // ── State subscription ─────────────────────────────────────────────────
    const handleStateChanged = (
      nextStateUnknown: unknown,
      changedKeysUnknown: unknown,
    ): void => {
      const nextState = nextStateUnknown as GameState;
      const changedKeys = changedKeysUnknown as
        | Set<keyof GameState>
        | undefined;
      if (!this.view3D) return;

      const galaxyMaybeChanged = !changedKeys || changedKeys.has("galaxy");
      const hyperlanesMaybeChanged =
        !changedKeys || changedKeys.has("hyperlanes");
      const portsMaybeChanged = !changedKeys || changedKeys.has("borderPorts");
      const routesMaybeChanged =
        !changedKeys ||
        changedKeys.has("activeRoutes") ||
        changedKeys.has("aiCompanies");

      const systemsChanged =
        nextState.galaxy.systems !== this.lastSystemsRef ||
        nextState.galaxy.empires !== this.lastEmpiresRef;
      const hyperlanesChanged =
        (nextState.hyperlanes ?? null) !== this.lastHyperlanesRef ||
        (nextState.borderPorts ?? null) !== this.lastBorderPortsRef;

      if (galaxyMaybeChanged && systemsChanged) {
        this.view3D.setGalaxy(
          nextState.galaxy.systems,
          nextState.hyperlanes ?? [],
          nextState.borderPorts ?? [],
          nextState.galaxy.empires,
        );
        this.lastSystemsRef = nextState.galaxy.systems;
        this.lastEmpiresRef = nextState.galaxy.empires;
        this.lastHyperlanesRef = nextState.hyperlanes ?? null;
        this.lastBorderPortsRef = nextState.borderPorts ?? null;
        this.rebuildSystemMarkers(nextState);
        this.buildHQMarkers(nextState);
      } else if (
        (galaxyMaybeChanged || hyperlanesMaybeChanged || portsMaybeChanged) &&
        hyperlanesChanged
      ) {
        this.view3D.setGalaxy(
          nextState.galaxy.systems,
          nextState.hyperlanes ?? [],
          nextState.borderPorts ?? [],
          nextState.galaxy.empires,
        );
        this.lastHyperlanesRef = nextState.hyperlanes ?? null;
        this.lastBorderPortsRef = nextState.borderPorts ?? null;
      }

      if (routesMaybeChanged) {
        const nextKey = buildGalaxyRouteTrafficStateKey(nextState);
        if (nextKey !== this.routeTrafficStateKey) {
          const visuals = buildGalaxyRouteTrafficVisuals(nextState);
          this.view3D.setRoutes(visuals);
          this.rebuildTrafficShips(nextState, visuals);
          this.routeTrafficStateKey = nextKey;
        }
      }

      // Re-tint system labels whenever the unlocked-empires set changes.
      this.view3D.setAccessibleEmpireIds(
        nextState.galaxy.empires
          .filter((e) => isEmpireAccessible(e.id, nextState))
          .map((e) => e.id),
      );

      // HQ markers depend on the company/route inputs as well as the galaxy
      // geometry — rebuild them whenever those change, not only on
      // setGalaxy(). The galaxy-set path above already built them once.
      if (galaxyMaybeChanged && systemsChanged) {
        this.lastHqMarkerKey = buildHQMarkersKey(nextState);
      } else {
        const hqKey = buildHQMarkersKey(nextState);
        if (hqKey !== this.lastHqMarkerKey) {
          this.lastHqMarkerKey = hqKey;
          this.buildHQMarkers(nextState);
        }
      }

      // Keep the company legend (rank, route count, names) and the bottom
      // filter's cycle/label in sync with the latest rankings.
      const legendKey = buildCompanyLegendKey(nextState);
      if (legendKey !== this.lastLegendKey) {
        this.lastLegendKey = legendKey;
        this.refreshCompanyUi(nextState);
      }
    };
    gameStore.on("stateChanged", handleStateChanged);

    const cleanup = (): void => {
      gameStore.off("stateChanged", handleStateChanged);
      for (const m of this.systemMarkers) {
        m.hitbox.destroy();
      }
      this.systemMarkers = [];
      this.sidebar?.destroy();
      this.sidebar = null;
      if (this.companyFilterButton) {
        this.companyFilterButton.bg.destroy();
        this.companyFilterButton.label.destroy();
        this.companyFilterButton.hit.destroy();
        this.companyFilterButton = null;
      }
      this.refreshCompanyFilterButton = null;
      this.lastHqMarkerKey = null;
      this.lastLegendKey = null;
      this.pendingFilterCompanyId = null;
      for (const btn of this.viewModeButtons) {
        btn.bg.destroy();
        btn.label.destroy();
        btn.hit.destroy();
      }
      this.viewModeButtons = [];
      this.destroyInfoCard();
      this.navDropdown?.destroy();
      this.navDropdown = null;
      this.toolbar?.destroy();
      this.toolbar = null;
      this.mapTooltip?.destroy();
      this.mapTooltip = null;
      this.routeOriginSystemId = null;
      this.holdTimerEvent?.remove();
      this.holdTimerEvent = null;
      setActiveGalaxyView(null);
      this.view3D?.destroy();
      this.view3D = null;
    };
    this.events.once("shutdown", cleanup);
    this.events.once("destroy", cleanup);
    if (this.pendingFilterCompanyId !== null) {
      this.applyCompanyFilter(this.pendingFilterCompanyId);
      this.pendingFilterCompanyId = null;
    }
  }

  /**
   * Place a pulsing accent ring at a system's 3D world position.
   * Call with `null` to clear the highlight.
   */
  highlightSystem(systemId: string | null): void {
    this.view3D?.setHighlightedSystem(systemId);
  }

  /**
   * Focus the 3D camera on a system and place a highlight ring on it.
   */
  focusSystem(systemId: string): void {
    this.view3D?.focusOnSystem(systemId);
    this.highlightSystem(systemId);
  }

  /**
   * Focus the 3D camera on a route's midpoint.
   * Clears any existing system highlight since we're now looking at a route.
   */
  focusRoute(routeId: string): void {
    this.view3D?.focusOnRoute(routeId);
    this.highlightSystem(null);
  }

  /** Scale ship movement speed. 1 = planning (default), ~12 = sim playback. */
  setShipSpeedMultiplier(multiplier: number): void {
    this.view3D?.setShipSpeedMultiplier(multiplier);
  }

  override update(_time: number, delta: number): void {
    if (!this.view3D) return;
    this.updateSystemMarkers();
    this.applyKeyboardPan(delta);
    this.view3D.update(delta / 1000);
  }

  private applyKeyboardPan(delta: number): void {
    if (!this.view3D) return;
    // World-units per ms → ~6 units at 60 fps. Scaled by zoom in view3D.translate.
    const speed = 0.1 * delta;
    let dx = 0;
    let dy = 0;

    const k = this.panKeys;
    const w = this.panKeysWASD;
    if (k?.left.isDown || w?.["A"]?.isDown) dx -= speed;
    if (k?.right.isDown || w?.["D"]?.isDown) dx += speed;
    if (k?.up.isDown || w?.["W"]?.isDown) dy += speed;
    if (k?.down.isDown || w?.["S"]?.isDown) dy -= speed;

    if (dx !== 0 || dy !== 0) {
      this.view3D.translate(dx, dy);
    }
  }

  /**
   * Called on hold-click (~450 ms) of an accessible system hitbox.
   * First hold sets the route origin; second hold on a different system opens
   * the route builder directly (without requiring a separate click).
   */
  private handleSystemHold(systemId: string): void {
    if (!this.routeOriginSystemId) {
      this.setRouteOrigin(systemId);
    } else if (this.routeOriginSystemId !== systemId) {
      this.openRouteBuilderFor(this.routeOriginSystemId, systemId);
    }
  }

  private setRouteOrigin(systemId: string): void {
    this.routeOriginSystemId = systemId;
    this.view3D?.setRouteOriginSystem(systemId);
    this.hudHintText?.setText(
      "Hold to set origin · Click another star to create route\nEsc to cancel",
    );

    // Escape key cancels selection.
    this.input.keyboard?.once("keydown-ESC", () => this.clearRouteSelection());
  }

  clearRouteSelection(): void {
    this.view3D?.setRouteOriginSystem(null);
    this.routeOriginSystemId = null;
    this.hudHintText?.setText(
      "Hold a star to start a route · Click to view system\nScroll to zoom · Drag to pan",
    );
  }

  /**
   * Hide just the "Jump to system…" search widget. SimPlaybackScene's
   * top-centre "⟫ SIMULATING … ⟪" label sits in the same horizontal band;
   * leaving the input visible produces text-on-text collision. The widget is
   * restored when playback shuts down (via setHudVisible(true)).
   */
  setNavigationSearchVisible(visible: boolean): void {
    this.navDropdown?.setVisible(visible);
    // AutocompleteInput's inner TextInput is backed by a real DOM <input>,
    // which is not hidden by the Phaser container's own visible flag. The
    // first child is that TextInput; its setVisible override toggles the DOM
    // element too, so no "Jump to system…" text survives over the sim label.
    const textInput = this.navDropdown?.list[0] as
      | Phaser.GameObjects.Container
      | undefined;
    textInput?.setVisible(visible);
  }

  /** Show or hide the HUD chrome (title, slots, hints, sidebar, toggles,
   *  system hitboxes). GalaxyView2D galaxy rendering is intentionally left
   *  visible so SimPlaybackScene can use it as a live backdrop. */
  setHudVisible(visible: boolean): void {
    this.hudBackdropLeft?.setVisible(visible);
    this.hudBackdropRight?.setVisible(visible);
    this.hudTitleLabel?.setVisible(visible);
    this.hudSlotsLabel?.setVisible(visible);
    this.hudHintText?.setVisible(visible);
    this.navDropdown?.setVisible(visible);
    this.sidebar?.setVisible(visible);
    if (this.companyFilterButton) {
      this.companyFilterButton.bg.setVisible(visible);
      this.companyFilterButton.label.setVisible(visible);
      this.companyFilterButton.hit.setVisible(visible);
    }
    for (const btn of this.viewModeButtons) {
      btn.bg.setVisible(visible);
      btn.label.setVisible(visible);
      btn.hit.setVisible(visible);
    }
    this.toolbar?.setVisible(visible);
    for (const m of this.systemMarkers) {
      m.hitbox.setVisible(visible);
    }
    if (!visible) this.mapTooltip?.setVisible(false);
  }

  private openRouteBuilderFor(
    originSystemId: string,
    destSystemId: string,
  ): void {
    const state = gameStore.getState();
    const { planets } = state.galaxy;

    const originPlanet = planets.find((p) => p.systemId === originSystemId);
    const destPlanet = planets.find((p) => p.systemId === destSystemId);

    this.clearRouteSelection();

    // Dim the 3D canvas so the modal reads cleanly over it.
    this.view3D?.setCanvasOpacity(0.15);
    const restoreOpacity = (): void => {
      this.view3D?.setCanvasOpacity(1);
    };

    openRouteBuilder(this, {
      ui: this.ui,
      title: "New Trade Route",
      initialOriginPlanetId: originPlanet?.id,
      initialDestinationPlanetId: destPlanet?.id,
      onComplete: (_result) => {
        restoreOpacity();
        // Rebuild route traffic visuals so newly created route appears.
        const fresh = gameStore.getState();
        const visuals = buildGalaxyRouteTrafficVisuals(fresh);
        this.view3D?.setRoutes(visuals);
        this.rebuildTrafficShips(fresh, visuals);
        this.routeTrafficStateKey = buildGalaxyRouteTrafficStateKey(fresh);
        this.syncLegendAfterRouteChange(fresh);
      },
      onCancel: () => {
        restoreOpacity();
      },
    });
  }

  private openRouteBuilderForPlanet(planetId: string): void {
    this.mapTooltip?.hide();
    this.clearRouteSelection();
    this.view3D?.setCanvasOpacity(0.15);
    const restoreOpacity = (): void => {
      this.view3D?.setCanvasOpacity(1);
    };
    openRouteBuilder(this, {
      ui: this.ui,
      title: "New Trade Route",
      initialOriginPlanetId: planetId,
      onComplete: (_result) => {
        restoreOpacity();
        const fresh = gameStore.getState();
        const visuals = buildGalaxyRouteTrafficVisuals(fresh);
        this.view3D?.setRoutes(visuals);
        this.rebuildTrafficShips(fresh, visuals);
        this.routeTrafficStateKey = buildGalaxyRouteTrafficStateKey(fresh);
        this.syncLegendAfterRouteChange(fresh);
      },
      onCancel: () => {
        restoreOpacity();
      },
    });
  }

  private buildHQMarkers(state: GameState): void {
    const markers: HQMarker3D[] = resolveHQMarkers(state).map((m) => ({
      systemId: m.systemId,
      isPlayer: m.isPlayer,
      companyId: m.companyId,
      name: m.name,
    }));
    this.view3D?.setHQMarkers3D(markers);
    this.view3D?.setHubLevel(state.stationHub?.level ?? 1);
  }

  /** Tell the map view which overlay chrome its labels must stay clear of. */
  private syncLabelAvoidance(): void {
    // The label declutterer only knows about the toolbar; any other visible
    // overlay text (sidebar rows, HUD hint/backdrops, nav field) can collide
    // with a projected system label too. Reserve every visible chrome rect.
    const rects: { x0: number; y0: number; x1: number; y1: number }[] = [];
    if (this.toolbar) rects.push(this.toolbar.getBounds());
    const reserve = (
      obj: { visible?: boolean; getBounds(): Phaser.Geom.Rectangle } | null,
    ) => {
      if (!obj || obj.visible === false) return;
      const b = obj.getBounds();
      rects.push({ x0: b.x, y0: b.y, x1: b.right, y1: b.bottom });
    };
    reserve(this.sidebar);
    reserve(this.hudBackdropLeft);
    reserve(this.hudBackdropRight);
    reserve(this.hudHintText);
    reserve(this.navDropdown);
    this.view3D?.setReservedRects(rects);
  }

  private computeVizRect(L: ReturnType<typeof getLayout>): {
    x: number;
    y: number;
    w: number;
    h: number;
  } {
    return {
      x: L.mainContentLeft + 4,
      y: L.contentTop + VIZ_TOP_STRIP,
      w: L.mainContentWidth - 8,
      h: L.contentHeight - VIZ_TOP_STRIP - VIZ_BOTTOM_STRIP,
    };
  }

  /**
   * Re-flow the 2D overlay chrome on canvas resize. The 3D viewport rect is
   * updated via `view3D.setViewport`, and the underlying Three.js
   * renderer/camera is resized via `view3D.setSize` so the WebGL drawing
   * buffer matches the new host-canvas dimensions.
   */
  private relayout(): void {
    const L = getLayout();

    // 3D viewport rect (overlay-side) + WebGL drawing buffer + camera aspect.
    this.vizRect = this.computeVizRect(L);
    this.view3D?.setViewport(this.vizRect);
    this.view3D?.setSize(L.gameWidth, L.gameHeight);
    this.toolbar?.reposition(L);

    // HUD overlay strip.
    const hudLabelTop = L.contentTop + 10;
    if (this.hudBackdropLeft) {
      this.hudBackdropLeft.setPosition(L.mainContentLeft + 8, hudLabelTop - 4);
    }
    if (this.hudBackdropRight) {
      this.hudBackdropRight.setPosition(
        L.mainContentLeft + L.mainContentWidth - 8,
        hudLabelTop - 4,
      );
    }
    this.hudTitleLabel?.setPosition(L.mainContentLeft + 16, hudLabelTop);
    this.hudSlotsLabel?.setPosition(
      L.mainContentLeft + 16,
      hudLabelTop + getTheme().fonts.caption.size + 4,
    );
    this.hudHintText?.setPosition(
      L.mainContentLeft + L.mainContentWidth - 16,
      hudLabelTop,
    );

    // Reposition the nav dropdown to stay centered in the top strip.
    if (this.navDropdown) {
      const navW = 180;
      const navX = Math.floor(
        L.mainContentLeft + L.mainContentWidth / 2 - navW / 2,
      );
      this.navDropdown.setPosition(navX, hudLabelTop - 3);
    }

    // Layer toggle row — reposition company filter button.
    const rowY = L.contentTop + L.contentHeight - 36;
    const x = L.mainContentLeft + 8;
    if (this.companyFilterButton) {
      const cf = this.companyFilterButton;
      cf.bg.setPosition(x, rowY);
      cf.label.setPosition(x + cf.width / 2, rowY + 15);
      cf.hit.setPosition(x, rowY);
    }
    let mx = x + TOGGLE_FILTER_WIDTH + 12;
    const modeGap = 4;
    for (const btn of this.viewModeButtons) {
      btn.bg.setPosition(mx, rowY);
      btn.label.setPosition(mx + btn.width / 2, rowY + 15);
      btn.hit.setPosition(mx, rowY);
      mx += btn.width + modeGap;
    }

    // Sidebar widget reflows in place — its row count is height-clamped, so
    // setSize() may show or hide rows depending on the new content height.
    // Create it when crossing into a wide layout, destroy it when compact.
    this.syncSidebar(L, gameStore.getState());

    // Reserved rects come from the *post-resize* chrome bounds, so recompute
    // only after every overlay above has moved.
    this.syncLabelAvoidance();
  }

  /**
   * Keep the sidebar in step with the current layout: create it on a
   * compact→wide resize, destroy it on wide→compact, and reflow + refill it
   * otherwise. Without this the legend never appeared/disappeared when the
   * viewport crossed the compact breakpoint.
   */
  private syncSidebar(L: ReturnType<typeof getLayout>, state: GameState): void {
    if (L.sidebarWidth <= 0) {
      if (this.sidebar) {
        this.sidebar.destroy();
        this.sidebar = null;
      }
      return;
    }
    if (!this.sidebar) {
      this.sidebar = new GalaxySidebarPanel(this, {
        x: L.sidebarLeft,
        y: L.contentTop,
        width: L.sidebarWidth,
        height: L.contentHeight,
      });
      this.sidebar.setDepth(40);
      this.sidebar.setSidebarData(this.gatherSidebarData(state));
      return;
    }
    this.sidebar.setPosition(L.sidebarLeft, L.contentTop);
    this.sidebar.setSize(L.sidebarWidth, L.contentHeight);
    this.sidebar.setSidebarData(this.gatherSidebarData(state));
  }

  private buildHud(
    state: GameState,
    theme: ReturnType<typeof getTheme>,
    L: ReturnType<typeof getLayout>,
  ): void {
    const sysUsed = getUsedLocalRouteSlots(state);
    const sysTot = getAvailableLocalRouteSlots(state);
    const empUsed = getUsedRouteSlots(state);
    const empTot = getAvailableRouteSlots(state);
    const galUsed = getUsedGalacticRouteSlots(state);
    const galTot = getAvailableGalacticRouteSlots(state);
    const slotsUsed = sysUsed + empUsed + galUsed;
    const slotsTotal = sysTot + empTot + galTot;

    const hudLabelTop = L.contentTop + 10;
    const addBackdrop = (
      x: number,
      y: number,
      w: number,
      h: number,
      ox: number,
      oy: number,
    ): Phaser.GameObjects.Rectangle =>
      this.add
        .rectangle(x, y, w, h, theme.colors.background, 0.46)
        .setStrokeStyle(1, theme.colors.panelBorder, 0.22)
        .setOrigin(ox, oy)
        .setDepth(900);

    this.hudBackdropLeft = addBackdrop(
      L.mainContentLeft + 8,
      hudLabelTop - 4,
      156,
      38,
      0,
      0,
    );
    this.hudBackdropRight = addBackdrop(
      L.mainContentLeft + L.mainContentWidth - 8,
      hudLabelTop - 4,
      280,
      42,
      1,
      0,
    );

    this.hudTitleLabel = new Label(this, {
      x: L.mainContentLeft + 16,
      y: hudLabelTop,
      text: "Galaxy Map",
      style: "caption",
      color: theme.colors.textDim,
    });
    this.hudTitleLabel.setDepth(901);
    this.hudSlotsLabel = new Label(this, {
      x: L.mainContentLeft + 16,
      y: hudLabelTop + getTheme().fonts.caption.size + 4,
      text: `Sys ${sysUsed}/${sysTot} · Emp ${empUsed}/${empTot} · Gal ${galUsed}/${galTot}`,
      style: "caption",
      color: slotsUsed >= slotsTotal ? theme.colors.loss : theme.colors.textDim,
    });
    this.hudSlotsLabel.setDepth(901);

    this.hudHintText = this.add
      .text(
        L.mainContentLeft + L.mainContentWidth - 16,
        hudLabelTop,
        "Scroll zoom · drag pan · hold to route\nClick a star · lines = routes",
        {
          fontSize: `${theme.fonts.caption.size}px`,
          fontFamily: theme.fonts.caption.family,
          color: colorToString(theme.colors.textDim),
          align: "right",
          fixedWidth: 360,
          wordWrap: { width: 360, useAdvancedWrap: true },
          stroke: "#000000",
          strokeThickness: 2,
        },
      )
      .setOrigin(1, 0)
      .setAlpha(0.85)
      .setDepth(901);

    // Navigation autocomplete — substring-matches the ~280 system names so
    // the player can type a few characters to jump anywhere. The previous
    // Dropdown rendered every system in one giant scroll list, which got
    // unwieldy fast and offered no search affordance.
    const navDropdownWidth = 180;
    const navDropdownX = Math.floor(
      L.mainContentLeft + L.mainContentWidth / 2 - navDropdownWidth / 2,
    );
    const navDropdownY = hudLabelTop - 3;
    this.navDropdown = new AutocompleteInput(this, {
      x: navDropdownX,
      y: navDropdownY,
      width: navDropdownWidth,
      height: 30,
      placeholder: "Jump to system…",
      getSuggestions: () => {
        // Read the latest galaxy each keystroke so this widget keeps working
        // across new-game / load events without rebuilding the HUD.
        return gameStore
          .getState()
          .galaxy.systems.map((s) => ({ id: s.id, label: s.name }));
      },
      onSelect: (item) => {
        this.focusSystem(item.id);
      },
    });
    this.navDropdown.setDepth(910);
  }

  /**
   * Sidebar info panel (left of the 3D viewport). Mirrors the sidebar slot
   * other scenes use — keeps the visual rhythm consistent and gives players
   * an at-a-glance read of empire roster and galaxy stats.
   */
  private buildSidebar(
    state: GameState,
    L: ReturnType<typeof getLayout>,
  ): void {
    if (L.sidebarWidth <= 0) return;
    this.sidebar = new GalaxySidebarPanel(this, {
      x: L.sidebarLeft,
      y: L.contentTop,
      width: L.sidebarWidth,
      height: L.contentHeight,
    });
    this.sidebar.setDepth(40);
    this.sidebar.setSidebarData(this.gatherSidebarData(state));
  }

  private gatherSidebarData(state: GameState): GalaxySidebarData {
    const empires = state.galaxy.empires;
    const systems = state.galaxy.systems;
    const hyperlanes = state.hyperlanes ?? [];

    // System count per empire so the player can rank empires by size at a
    // glance — matches the visual mass of empire halos in the 3D view.
    const empSystemCount = new Map<string, number>();
    for (const sys of systems) {
      empSystemCount.set(
        sys.empireId,
        (empSystemCount.get(sys.empireId) ?? 0) + 1,
      );
    }
    const empiresSorted = [...empires].sort(
      (a, b) =>
        (empSystemCount.get(b.id) ?? 0) - (empSystemCount.get(a.id) ?? 0),
    );

    const rankings = rankCompanies(state);
    return {
      systemCount: systems.length,
      empireCount: empires.length,
      hyperlaneCount: hyperlanes.length,
      playerEmpireName:
        empires.find((e) => e.id === state.playerEmpireId)?.name ?? "—",
      companies: rankings.map((r) => ({
        id: r.companyId,
        name: r.name,
        color: getCompanyColor(r.companyId),
        rank: r.rank,
        routeCount: r.routeCount,
        isPlayer: r.isPlayer,
      })),
      activeCompanyId: this.companyFilter,
      onCompanyClick: (id: string) => {
        // Toggle: clicking the active company again resets to All.
        this.setCompanyFilter(this.companyFilter === id ? null : id);
      },
      empires: empiresSorted.map((emp) => ({
        id: emp.id,
        name: emp.name,
        color: emp.color,
        systemCount: empSystemCount.get(emp.id) ?? 0,
        tariffRate: emp.tariffRate,
        accessible: isEmpireAccessible(emp.id, state),
      })),
    };
  }

  /**
   * Bottom row: company filter that cycles `null → player → each AI co → null`.
   * Routes/ships not matching the filter are ghosted; layer visibility is
   * owned by MapLayerToolbar + MapLayerController.
   */
  private buildLayerToggleRow(
    state: GameState,
    theme: ReturnType<typeof getTheme>,
    L: ReturnType<typeof getLayout>,
  ): void {
    // Build the filter cycle from the current set of companies in play.
    this.companyFilterCycle = [
      null,
      "player",
      ...state.aiCompanies.map((c) => c.id),
    ];
    const labelForFilter = (id: string | null): string => {
      if (id === null) return "Filter: All Companies";
      // Read live state: a replacement rival can join after this was built.
      const live = gameStore.getState();
      if (id === "player") return `Filter: ${live.companyName}`;
      const co = live.aiCompanies.find((c) => c.id === id);
      return `Filter: ${co?.name ?? id}`;
    };

    const rowY = L.contentTop + L.contentHeight - 36;
    const x = L.mainContentLeft + 8;

    // Company filter — wider button, separate row slot. Custom isOn() returns
    // true whenever a filter is active so the styling reflects "filtering on".
    const filterWidth = TOGGLE_FILTER_WIDTH;
    const filterBg = this.add
      .rectangle(x, rowY, filterWidth, 30, theme.colors.panelBg, 0.72)
      .setStrokeStyle(1, theme.colors.panelBorder, 0.6)
      .setOrigin(0, 0)
      .setDepth(902);
    const filterText = this.add
      .text(
        x + filterWidth / 2,
        rowY + 15,
        labelForFilter(this.companyFilter),
        {
          fontSize: `${theme.fonts.caption.size}px`,
          fontFamily: theme.fonts.caption.family,
          color: colorToString(theme.colors.text),
        },
      )
      .setOrigin(0.5, 0.5)
      .setDepth(903);
    const filterHit = this.add
      .zone(x, rowY, filterWidth, 30)
      .setOrigin(0, 0)
      .setInteractive({ cursor: "pointer", useHandCursor: true });
    const refreshFilter = (): void => {
      const on = this.companyFilter !== null;
      filterBg.setFillStyle(
        on ? theme.colors.accent : theme.colors.panelBg,
        on ? 0.5 : 0.85,
      );
      filterBg.setStrokeStyle(
        1,
        on ? theme.colors.accent : theme.colors.panelBorder,
        on ? 0.9 : 0.6,
      );
      filterText.setText(labelForFilter(this.companyFilter));
      filterText.setColor(
        colorToString(on ? theme.colors.text : theme.colors.textDim),
      );
    };
    filterHit.on("pointerup", () => {
      getAudioDirector().sfx("ui_tab_switch");
      this.cycleCompanyFilter();
    });
    refreshFilter();
    // The legend and the bottom filter are two views of ONE `companyFilter`.
    // Store the refresher so setCompanyFilter() keeps this button's label and
    // styling in sync no matter which control changed the filter.
    this.refreshCompanyFilterButton = refreshFilter;
    this.companyFilterButton = {
      bg: filterBg,
      label: filterText,
      hit: filterHit,
      width: filterWidth,
    };

    // View-mode toggle: Default | Cargo | Political. Tints route lines:
    //  - default → neutral player/AI colors
    //  - cargo → cargo-type color
    //  - political → owning company's empire color
    const modes: { id: "default" | "cargo" | "political"; label: string }[] = [
      { id: "default", label: "Default" },
      { id: "cargo", label: "Cargo" },
      { id: "political", label: "Political" },
    ];
    const modeWidth = 78;
    const modeGap = 4;
    let modeX = x + filterWidth + 12;
    this.viewModeButtons = [];

    const refreshModeButtons = (): void => {
      for (let i = 0; i < this.viewModeButtons.length; i++) {
        const btn = this.viewModeButtons[i];
        const on = this.mapViewMode === modes[i].id;
        btn.bg.setFillStyle(
          on ? theme.colors.accent : theme.colors.panelBg,
          on ? 0.5 : 0.85,
        );
        btn.bg.setStrokeStyle(
          1,
          on ? theme.colors.accent : theme.colors.panelBorder,
          on ? 0.9 : 0.6,
        );
        btn.label.setColor(
          colorToString(on ? theme.colors.text : theme.colors.textDim),
        );
      }
    };

    for (const mode of modes) {
      const bg = this.add
        .rectangle(modeX, rowY, modeWidth, 30, theme.colors.panelBg, 0.72)
        .setStrokeStyle(1, theme.colors.panelBorder, 0.6)
        .setOrigin(0, 0)
        .setDepth(902);
      const label = this.add
        .text(modeX + modeWidth / 2, rowY + 15, mode.label, {
          fontSize: `${theme.fonts.caption.size}px`,
          fontFamily: theme.fonts.caption.family,
          color: colorToString(theme.colors.textDim),
        })
        .setOrigin(0.5, 0.5)
        .setDepth(903);
      const hit = this.add
        .zone(modeX, rowY, modeWidth, 30)
        .setOrigin(0, 0)
        .setInteractive({ cursor: "pointer", useHandCursor: true })
        .setName(`btn-map-view-${mode.id}`);
      hit.on("pointerup", () => {
        if (this.mapViewMode === mode.id) return;
        this.mapViewMode = mode.id;
        getAudioDirector().sfx("ui_tab_switch");
        this.applyMapViewMode();
        refreshModeButtons();
      });
      this.viewModeButtons.push({ bg, label, hit, width: modeWidth });
      modeX += modeWidth + modeGap;
    }
    refreshModeButtons();
    this.applyMapViewMode();
  }

  /**
   * Push the current view mode + owner color palette into the galaxy view
   * and request an immediate re-render of route geometry.
   */
  private applyMapViewMode(): void {
    if (!this.view3D) return;
    const state = gameStore.getState();
    const empireColorById = new Map<string, number>();
    for (const emp of state.galaxy.empires) {
      empireColorById.set(emp.id, emp.color);
    }
    const ownerColors = new Map<string, number>();
    const playerEmpireColor = empireColorById.get(state.playerEmpireId);
    if (playerEmpireColor !== undefined) {
      ownerColors.set("player", playerEmpireColor);
    }
    for (const co of state.aiCompanies) {
      const c = empireColorById.get(co.empireId);
      if (c !== undefined) ownerColors.set(co.id, c);
    }
    this.view3D.setRouteOwnerColors(ownerColors);
    this.view3D.setRouteViewMode(this.mapViewMode);
  }

  private installLayerController(): void {
    if (!this.view3D) return;

    this.view3D.setEmpireLabelsVisible(
      mapLayerController.isVisible("empire-names"),
    );
    this.view3D.setEmpireHalosVisible(
      mapLayerController.isVisible("empire-borders"),
    );
    this.view3D.setTerritoryBordersVisible(
      mapLayerController.isVisible("empire-borders"),
    );
    this.view3D.setSystemsVisible(mapLayerController.isVisible("systems"));
    this.showSystemNames = mapLayerController.isVisible("system-names");
    this.view3D.setHyperlanesVisible(
      mapLayerController.isVisible("hyperlanes"),
    );
    this.view3D.setShipsVisible(mapLayerController.isVisible("ships"));
    this.view3D.setTrafficVisible(mapLayerController.isVisible("traffic"));

    const onLayerChange = (id: unknown): void => {
      if (!this.view3D) return;
      const layerId = id as LayerId;
      const on = mapLayerController.isVisible(layerId);
      switch (layerId) {
        case "empire-names":
          this.view3D.setEmpireLabelsVisible(on);
          break;
        case "empire-borders":
          this.view3D.setEmpireHalosVisible(on);
          this.view3D.setTerritoryBordersVisible(on);
          break;
        case "system-names":
          this.showSystemNames = on;
          break;
        case "systems":
          this.view3D.setSystemsVisible(on);
          break;
        case "hyperlanes":
          this.view3D.setHyperlanesVisible(on);
          break;
        case "ships":
          this.view3D.setShipsVisible(on);
          break;
        case "traffic":
          this.view3D.setTrafficVisible(on);
          break;
        default:
          break;
      }
    };

    mapLayerController.on("change", onLayerChange);
    this.events.once("shutdown", () =>
      mapLayerController.off("change", onLayerChange),
    );
    this.events.once("destroy", () =>
      mapLayerController.off("change", onLayerChange),
    );
  }

  private refreshSidebar(): void {
    this.sidebar?.setSidebarData(this.gatherSidebarData(gameStore.getState()));
  }

  /**
   * Single source of truth for the company filter. Both the sidebar legend
   * and the bottom cycle button call this, and it refreshes BOTH controls plus
   * the routes/ships filter, so the legend and the map can never disagree.
   */
  applyCompanyFilter(companyId: string | null): void {
    this.setCompanyFilter(companyId);
  }

  private setCompanyFilter(next: string | null): void {
    // Unknown / stale ids would ghost every route; validate against live state.
    if (
      next !== null &&
      next !== "player" &&
      !gameStore.getState().aiCompanies.some((c) => c.id === next)
    ) {
      next = null;
    }
    this.companyFilter = next;
    this.view3D?.setRouteCompanyFilter(next);
    this.refreshCompanyFilterButton?.();
    this.refreshSidebar();
  }

  private cycleCompanyFilter(): void {
    const idx = this.companyFilterCycle.indexOf(this.companyFilter);
    const next =
      this.companyFilterCycle[(idx + 1) % this.companyFilterCycle.length];
    this.setCompanyFilter(next);
  }

  /**
   * Rebuild the bottom filter's cycle + legend when the company set changes
   * (new game, replacement rival, bankruptcy) and refresh both controls.
   */
  private refreshCompanyUi(state: GameState): void {
    this.companyFilterCycle = [
      null,
      "player",
      ...state.aiCompanies.map((c) => c.id),
    ];
    // Drop a filter that points at a company that no longer exists.
    if (
      this.companyFilter !== null &&
      !this.companyFilterCycle.includes(this.companyFilter)
    ) {
      this.companyFilter = null;
      this.view3D?.setRouteCompanyFilter(null);
    }
    this.refreshCompanyFilterButton?.();
    this.refreshSidebar();
  }

  /**
   * After a route is created from the map (RouteBuilder callback), the store's
   * stateChanged subscriber may not fire for our own scene sync — so refresh
   * the legend rank/route counts and the company controls explicitly.
   */
  private syncLegendAfterRouteChange(state: GameState): void {
    this.lastLegendKey = buildCompanyLegendKey(state);
    this.refreshCompanyUi(state);
  }

  private buildSystemMarkers(state: GameState): void {
    const { systems, empires } = state.galaxy;
    const empireMap = new Map(empires.map((e) => [e.id, e] as const));
    const accessibleByEmp = new Map<string, boolean>();
    for (const emp of empires) {
      accessibleByEmp.set(emp.id, isEmpireAccessible(emp.id, state));
    }

    for (const sys of systems) {
      const accessible = accessibleByEmp.get(sys.empireId) ?? false;
      const hitbox = this.add
        .zone(0, 0, 36, 36)
        .setOrigin(0.5, 0.5)
        .setInteractive({ cursor: "pointer", useHandCursor: true });

      const empire = empireMap.get(sys.empireId);

      // Tooltip: show system name + empire, with lock status if inaccessible.
      if (this.mapTooltip) {
        let tipText = `${sys.name} · ${empire?.name ?? "Frontier"}`;
        if (!accessible) tipText += "\n[Locked — empire access required]";
        this.mapTooltip.attachTo(hitbox, tipText);
      }

      hitbox.on("pointerdown", () => {
        this.holdFired = false;
        this.holdTimerEvent?.remove();
        if (!accessible) return;
        this.holdTimerEvent = this.time.delayedCall(450, () => {
          this.holdFired = true;
          this.handleSystemHold(sys.id);
        });
      });

      hitbox.on("pointerup", () => {
        this.holdTimerEvent?.remove();
        this.holdTimerEvent = null;
        if (this.holdFired) {
          this.holdFired = false;
          return;
        }
        getAudioDirector().sfx("map_star_select");
        if (accessible) {
          // Route-selection mode: first click after hold sets destination.
          if (this.routeOriginSystemId && this.routeOriginSystemId !== sys.id) {
            this.openRouteBuilderFor(this.routeOriginSystemId, sys.id);
            return;
          }
          // Zoom into the system in-place — planets fade in as the camera
          // gets close. No separate system scene anymore.
          this.view3D?.flyToSystem(sys.id);
          return;
        }
        // Locked empire — show info card instead of navigating.
        const proj = this.view3D?.projectToScreenDesign(
          this.view3D.getSystemWorldPosition(sys.id) ?? { x: 0, y: 0, z: 0 },
        );
        const empName = empire?.name ?? "Unknown";
        this.destroyInfoCard();
        this.empireInfoCard = this.createEmpireInfoCard(
          proj?.x ?? this.vizRect.x + this.vizRect.w / 2,
          proj?.y ?? this.vizRect.y + this.vizRect.h / 2,
          empName,
          empire,
          state,
          false,
        );
      });

      hitbox.on("pointerout", () => {
        this.holdTimerEvent?.remove();
        this.holdTimerEvent = null;
        this.holdFired = false;
      });

      this.systemMarkers.push({ system: sys, hitbox, accessible });
    }
  }

  private rebuildSystemMarkers(state: GameState): void {
    for (const m of this.systemMarkers) m.hitbox.destroy();
    this.systemMarkers = [];
    this.buildSystemMarkers(state);
  }

  /**
   * Show or hide the planet tooltip when the player hovers a planet in the
   * zoomed-in system view. Planet lookup is done lazily off gameStore so we
   * don't have to re-pass planet data on every state change.
   */
  private showPlanetTooltip(planetId: string | null): void {
    if (!this.mapTooltip) return;
    if (!planetId) {
      this.mapTooltip.hide();
      return;
    }
    const state = gameStore.getState();
    const planet = state.galaxy.planets.find((p) => p.id === planetId);
    if (!planet) {
      this.mapTooltip.hide();
      return;
    }
    const lines: string[] = [
      `${planet.name}`,
      `${planet.type} · ${planet.biome}`,
      `Pop: ${Math.round(planet.population).toLocaleString()}`,
    ];
    if (planet.productionTags.length > 0) {
      lines.push(`Makes: ${planet.productionTags.join(", ")}`);
    }
    if (planet.consumptionTags.length > 0) {
      lines.push(`Needs: ${planet.consumptionTags.join(", ")}`);
    }
    if (planet.specialResource) {
      lines.push(`★ ${planet.specialResource}`);
    }
    const ptr = this.input.activePointer;
    this.mapTooltip.showAt(lines.join("\n"), ptr.x + 12, ptr.y + 12);
  }

  private showStationTooltip(): void {
    if (!this.mapTooltip) return;
    const state = gameStore.getState();
    const hub = state.stationHub;
    if (!hub) return;

    const levelNames = ["", "Outpost", "Station", "Platform", "Starport"];
    const levelName = levelNames[hub.level] ?? `Level ${hub.level}`;
    const system = state.galaxy.systems.find((s) => s.id === hub.systemId);
    const systemName = system?.name ?? hub.systemId;

    const lines: string[] = [
      `${levelName} (Lv ${hub.level})`,
      `Location: ${systemName}`,
    ];

    if (hub.rooms.length > 0) {
      lines.push(`Rooms: ${hub.rooms.length}`);
      const roomLabels = hub.rooms
        .map((r) => r.type.replace(/([A-Z])/g, " $1").trim())
        .slice(0, 6);
      lines.push(...roomLabels.map((r) => `  · ${r}`));
      if (hub.rooms.length > 6) lines.push(`  · +${hub.rooms.length - 6} more`);
    } else {
      lines.push("No modules installed");
    }

    const ptr = this.input.activePointer;
    this.mapTooltip.showAt(lines.join("\n"), ptr.x + 12, ptr.y + 12);
  }

  /**
   * Rebuild 3D ships from the latest route traffic visuals.
   * Delegates entirely to GalaxyView3D.
   */
  private rebuildTrafficShips(
    _state: GameState,
    visuals: RouteTrafficVisual[],
  ): void {
    if (!this.view3D) return;
    const view = this.view3D;
    view.setShips(visuals, (routeId) => {
      return visuals.find((v) => v.routeId === routeId)?.ownerId === "player";
    });
    // Apply current layer/filter state to newly spawned ships.
    view.setShipsVisible(mapLayerController.isVisible("ships"));
    view.setTrafficVisible(mapLayerController.isVisible("traffic"));
    if (this.companyFilter !== null) {
      view.setRouteCompanyFilter(this.companyFilter);
    }
  }

  private updateSystemMarkers(): void {
    if (!this.view3D) return;
    // LOD: when the camera is pulled back the galaxy fills the viewport with
    // tiny, overlapping system labels. Beyond this distance threshold we hide
    // system names and let the empire-name layer carry orientation. The
    // threshold scales with galaxy size so it works for tiny and huge galaxies
    // alike. Star hitboxes stay clickable regardless.
    const camDist = this.view3D.getCameraDistance();
    const halfExtent = this.view3D.getGalaxyHalfExtent();

    // Labels are now rendered as 3D sprites inside GalaxyView3D — delegate
    // LOD and toggle control there.
    this.view3D.updateSystemLabelLOD(camDist, halfExtent, this.showSystemNames);

    // Screen-space bounding box check to prevent overlapping labels.
    // Instead of a rigid grid (which suffers from boundary straddling overlaps),
    // we check against already-placed labels.
    const placedBoxes: { l: number; r: number; t: number; b: number }[] = [];
    const charWidth = 7;
    const labelHeight = 24;

    type Project = { proj: ProjectedScreen; world: Vec3 } | null;
    const projects: Project[] = new Array(this.systemMarkers.length);
    for (let i = 0; i < this.systemMarkers.length; i++) {
      const world = this.view3D.getSystemWorldPosition(
        this.systemMarkers[i].system.id,
      );
      projects[i] = world
        ? { proj: this.view3D.projectToScreenDesign(world), world }
        : null;
    }
    const labelDecisions: boolean[] = new Array(this.systemMarkers.length);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.systemMarkers.length; i++) {
        const m = this.systemMarkers[i];
        const p = projects[i];
        if (!p || !p.proj.visible) {
          labelDecisions[i] = false;
          continue;
        }
        if (pass === 0 && !m.accessible) continue;
        if (pass === 1 && m.accessible) continue;
        if (labelDecisions[i] !== undefined) continue;

        // Approximate width of this label
        const width = m.system.name.length * charWidth;
        const height = labelHeight;

        // 0.5, 1 origin means centered horizontally, bottom aligned vertically
        // We'll use a generic top/bottom that usually covers the text safely.
        // Label floats above the star. Average offset looks to be about 30px.
        const offset = 30;

        const l = p.proj.x - width / 2;
        const r = p.proj.x + width / 2;
        const b = p.proj.y - offset;
        const t = b - height;

        // Check overlap with padding
        const PAD = 4;
        let overlap = false;
        for (const box of placedBoxes) {
          if (
            !(
              r + PAD < box.l ||
              l - PAD > box.r ||
              b + PAD < box.t ||
              t - PAD > box.b
            )
          ) {
            overlap = true;
            break;
          }
        }

        if (overlap) {
          labelDecisions[i] = false;
        } else {
          placedBoxes.push({ l, r, t, b });
          labelDecisions[i] = true;
        }
      }
    }

    // Apply grid-collision label decisions: collect suppressed system IDs and
    // push them to the view so its per-frame render loop skips them.
    const suppressed: string[] = [];
    for (let i = 0; i < this.systemMarkers.length; i++) {
      if (labelDecisions[i] === false) {
        suppressed.push(this.systemMarkers[i].system.id);
      }
    }
    this.view3D.setSuppressedSystemLabels(suppressed);

    for (let i = 0; i < this.systemMarkers.length; i++) {
      const m = this.systemMarkers[i];
      const p = projects[i];
      if (!p) {
        m.hitbox.setVisible(false);
        continue;
      }
      const visible = p.proj.visible;
      m.hitbox.setVisible(visible);
      if (!visible) continue;
      m.hitbox.setPosition(p.proj.x, p.proj.y);
    }
  }

  private installCameraInput(): void {
    const inViewport = (worldX: number, worldY: number): boolean =>
      worldX >= this.vizRect.x &&
      worldX <= this.vizRect.x + this.vizRect.w &&
      worldY >= this.vizRect.y &&
      worldY <= this.vizRect.y + this.vizRect.h;

    const onWheel = (
      _ptr: Phaser.Input.Pointer,
      _objs: unknown,
      _dx: number,
      dy: number,
    ): void => {
      if (!this.view3D) return;
      this.view3D.zoom(dy * 0.06);
    };
    this.input.on("wheel", onWheel);

    let dragging = false;
    let dragMoved = false;
    let lastX = 0;
    let lastY = 0;
    const onDown = (ptr: Phaser.Input.Pointer): void => {
      if (!inViewport(ptr.worldX, ptr.worldY)) return;
      dragging = true;
      dragMoved = false;
      lastX = ptr.x;
      lastY = ptr.y;
    };
    const onUp = (): void => {
      dragging = false;
    };
    const onMove = (ptr: Phaser.Input.Pointer): void => {
      if (!dragging || !this.view3D) return;
      const dx = ptr.x - lastX;
      const dy = ptr.y - lastY;
      if (!dragMoved && Math.abs(dx) + Math.abs(dy) < 4) return;
      dragMoved = true;
      lastX = ptr.x;
      lastY = ptr.y;
      this.view3D.pan(dx, dy);
    };
    this.input.on("pointerdown", onDown);
    this.input.on("pointerup", onUp);
    this.input.on("pointerupoutside", onUp);
    this.input.on("pointermove", onMove);

    // Keyboard pan — arrow keys + WASD
    this.panKeys = this.input.keyboard?.createCursorKeys() ?? null;
    this.panKeysWASD =
      (this.input.keyboard?.addKeys("W,A,S,D") as Record<
        string,
        Phaser.Input.Keyboard.Key
      >) ?? null;

    const cleanup = (): void => {
      this.input.off("wheel", onWheel);
      this.input.off("pointerdown", onDown);
      this.input.off("pointerup", onUp);
      this.input.off("pointerupoutside", onUp);
      this.input.off("pointermove", onMove);
    };
    this.events.once("shutdown", cleanup);
    this.events.once("destroy", cleanup);
  }

  private installInfoCardDismiss(): void {
    this.input.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      const overObjects = this.input.hitTestPointer(pointer);
      if (overObjects.length === 0) {
        this.destroyInfoCard();
      }
    });
  }

  private destroyInfoCard(): void {
    if (this.empireInfoCard) {
      this.empireInfoCard.destroy(true);
      this.empireInfoCard = null;
    }
  }

  private createEmpireInfoCard(
    screenX: number,
    screenY: number,
    name: string,
    empire: Empire | undefined,
    state: GameState,
    accessible: boolean,
  ): Phaser.GameObjects.Container {
    const theme = getTheme();
    const container = this.add.container(screenX + 20, screenY - 20);
    container.setDepth(950);
    const cardW = 260;
    // Each text line is caption size (12px). ~7.2px/char for monospace-like fonts.
    // Subtract 20px (10px left pad + 10px right margin) from cardW for usable text.
    const maxLineChars = Math.floor(
      (cardW - 20) / (theme.fonts.caption.size * 0.6),
    );
    const truncLine = (s: string) =>
      s.length > maxLineChars ? s.slice(0, maxLineChars - 1) + "…" : s;

    const lines: string[] = [name];
    if (empire) {
      lines.push(truncLine(`Leader: ${empire.leaderName}`));
      lines.push(truncLine(`Disposition: ${empire.disposition}`));
      lines.push(`Tariff: ${Math.round(empire.tariffRate * 100)}%`);
      const policy = state.empireTradePolicies[empire.id];
      if (policy) {
        if (policy.bannedImports.length > 0) {
          lines.push(
            truncLine(`Import Ban: ${policy.bannedImports.join(", ")}`),
          );
        }
        if (policy.bannedExports.length > 0) {
          lines.push(
            truncLine(`Export Ban: ${policy.bannedExports.join(", ")}`),
          );
        }
        if (policy.tariffSurcharge > 0) {
          lines.push(
            `Surcharge: +${Math.round(policy.tariffSurcharge * 100)}%`,
          );
        }
      }
    }
    lines.push(accessible ? "Status: Unlocked" : "Status: Locked 🔒");

    const lineHeight = 16;
    const cardH = lines.length * lineHeight + 16;

    const bg = this.add.graphics();
    bg.fillStyle(theme.colors.panelBg, 0.92);
    fillChamferedRect(bg, 0, 0, cardW, cardH, theme.shape.container.chamfer);
    bg.lineStyle(1, theme.colors.panelBorder, 0.6);
    strokeChamferedRect(bg, 0, 0, cardW, cardH, theme.shape.container.chamfer);
    container.add(bg);

    for (let i = 0; i < lines.length; i++) {
      const isTitle = i === 0;
      const txt = this.add
        .text(10, 8 + i * lineHeight, lines[i], {
          fontSize: `${isTitle ? theme.fonts.body.size : theme.fonts.caption.size}px`,
          fontFamily: isTitle
            ? theme.fonts.body.family
            : theme.fonts.caption.family,
          color: colorToString(
            isTitle ? theme.colors.accent : theme.colors.text,
          ),
          stroke: "#000000",
          strokeThickness: 1,
        })
        .setOrigin(0, 0);
      container.add(txt);
    }

    return container;
  }
}
