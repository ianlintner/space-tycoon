import { describe, it, expect, vi } from "vitest";
import * as Phaser from "phaser";
import { GameHUDScene } from "../GameHUDScene.ts";
import { isLiveHudSceneStatus } from "../hudActionPrompt.ts";

type HudInternals = Record<string, (...args: unknown[]) => unknown>;
const hudMethods = GameHUDScene.prototype as unknown as HudInternals;

/**
 * Empirical regression for the stopped-HUD callback path: content scenes call
 * `hud.switchContentScene()` after the Scene Manager has shut the HUD down.
 * These tests invoke the REAL GameHUDScene methods on a minimal stand-in whose
 * `sys.settings.status` mirrors Phaser's lifecycle; if the guard is removed,
 * the UI helpers are reached and the test fails even without a canvas.
 */
function stoppedHud(): {
  hud: Record<string, unknown>;
  ui: {
    updateActionPrompt: ReturnType<typeof vi.fn>;
    updateNavVisualState: ReturnType<typeof vi.fn>;
    rebuildTabStrip: ReturnType<typeof vi.fn>;
    bringToTop: ReturnType<typeof vi.fn>;
  };
} {
  const ui = {
    updateActionPrompt: vi.fn(),
    updateNavVisualState: vi.fn(),
    rebuildTabStrip: vi.fn(),
    bringToTop: vi.fn(),
  };
  const hud: Record<string, unknown> = {
    sys: { settings: { status: Phaser.Scenes.SHUTDOWN } },
    settingsPanel: null,
    activeContentScene: "RoutesScene",
    overlaySceneKeys: [],
    contentSceneKeys: [],
    scene: {
      isActive: () => false,
      isPaused: () => false,
      stop: vi.fn(),
      launch: vi.fn(),
      bringToTop: ui.bringToTop,
    },
    lastVisitedByGroup: new Map(),
    // Bind the REAL private liveness guard so the test exercises production
    // logic, not a re-implementation of it.
    isHudUiLive: hudMethods.isHudUiLive,
    ...ui,
  };
  return { hud, ui };
}

describe("GameHUDScene stopped-scene liveness", () => {
  it("does not touch destroyed HUD widgets from switchContentScene", () => {
    const { hud, ui } = stoppedHud();
    expect(() =>
      hudMethods.switchContentScene.call(hud, "GalaxyMapScene"),
    ).not.toThrow();
    expect(ui.updateActionPrompt).not.toHaveBeenCalled();
    expect(ui.updateNavVisualState).not.toHaveBeenCalled();
    expect(ui.rebuildTabStrip).not.toHaveBeenCalled();
    expect(ui.bringToTop).not.toHaveBeenCalled();
  });

  it("does not touch destroyed HUD widgets from relayout", () => {
    const { hud } = stoppedHud();
    expect(() => hudMethods.relayout.call(hud)).not.toThrow();
  });

  it("still treats CREATING and RUNNING scenes as live", () => {
    expect(isLiveHudSceneStatus(Phaser.Scenes.CREATING)).toBe(true);
    expect(isLiveHudSceneStatus(Phaser.Scenes.RUNNING)).toBe(true);
    expect(isLiveHudSceneStatus(Phaser.Scenes.PAUSED)).toBe(true);
  });

  it("rejects PENDING, SHUTDOWN and DESTROYED scene statuses", () => {
    expect(isLiveHudSceneStatus(Phaser.Scenes.PENDING)).toBe(false);
    expect(isLiveHudSceneStatus(Phaser.Scenes.SHUTDOWN)).toBe(false);
    expect(isLiveHudSceneStatus(Phaser.Scenes.DESTROYED)).toBe(false);
  });
});
