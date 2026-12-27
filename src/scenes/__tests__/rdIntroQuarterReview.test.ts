import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Phaser from "phaser";
import { gameStore } from "../../data/GameStore.ts";
import { RdAdviser } from "../../game/adviser/RdAdviser.ts";
import { RD_CHIEFS } from "../../game/adviser/RdChiefs.ts";
import { GameHUDScene } from "../GameHUDScene.ts";

/**
 * Research unlocks on turn 3, i.e. in the same tick that hands playback over
 * to the quarter report. The R&D chief's intro used to open on top of that
 * report, and closing it sent the player to the research tree: the report was
 * gone before they could read it or press Continue.
 *
 * These tests run the REAL GameHUDScene methods on a minimal stand-in with a
 * manual clock.
 */
type HudMethods = Record<string, (...args: unknown[]) => unknown>;
const real = GameHUDScene.prototype as unknown as HudMethods;
const chief = RD_CHIEFS[0];

type IntroOptions = {
  canOpen: () => boolean;
  onBlocked: () => void;
  onDismiss: () => void;
};

function makeHud(activeContentScene: string) {
  const timers: Array<() => void> = [];
  const drain = vi.fn(() => Promise.resolve());
  const launched: string[] = [];
  const hud: Record<string, unknown> = {
    sys: { settings: { status: Phaser.Scenes.SHUTDOWN } },
    settingsPanel: null,
    activeContentScene,
    overlaySceneKeys: [],
    contentSceneKeys: [],
    scene: {
      isActive: () => false,
      isPaused: () => false,
      stop: vi.fn(),
      launch: (key: string) => launched.push(key),
      bringToTop: vi.fn(),
    },
    lastVisitedByGroup: new Map(),
    isHudUiLive: () => false,
    adviserPanel: { clear: vi.fn() },
    updateAdviserBadge: vi.fn(),
    sceneUi: { hasAnyLayer: () => false },
    rdIntroPending: false,
    heldRdIntro: null,
    maybeDrainDialogueQueue: drain,
    time: {
      delayedCall: (_ms: number, fn: () => void) => timers.push(fn),
    },
    scheduleRdIntro: real.scheduleRdIntro,
    holdRdIntro: real.holdRdIntro,
    releaseHeldRdIntro: real.releaseHeldRdIntro,
    switchContentScene: real.switchContentScene,
  };
  return {
    hud,
    drain,
    launched,
    schedule: () => (hud.scheduleRdIntro as (c: unknown) => void)(chief),
    goTo: (key: string) => (hud.switchContentScene as (k: string) => void)(key),
    tick: () => {
      for (const fn of timers.splice(0)) fn();
    },
  };
}

describe("R&D intro during the quarter review", () => {
  let intros: IntroOptions[];

  beforeEach(() => {
    intros = [];
    vi.spyOn(gameStore, "update").mockImplementation(() => undefined);
    vi.spyOn(RdAdviser.prototype, "introduce").mockImplementation(((
      opts: IntroOptions,
    ) => {
      intros.push(opts);
    }) as unknown as typeof RdAdviser.prototype.introduce);
  });
  afterEach(() => vi.restoreAllMocks());

  it("does not open over the quarter report", () => {
    const h = makeHud("TurnReportScene");
    h.schedule();
    h.tick();
    expect(intros).toHaveLength(0);
    expect(h.hud.activeContentScene).toBe("TurnReportScene");
    // Parked, not pending: news stays readable from the report.
    expect(h.hud.rdIntroPending).toBe(false);
  });

  it("does not open over playback, then waits for the report too", () => {
    const h = makeHud("SimPlaybackScene");
    h.schedule();
    h.tick();
    h.goTo("TurnReportScene");
    h.tick();
    expect(intros).toHaveLength(0);
    expect(h.hud.activeContentScene).toBe("TurnReportScene");
  });

  it("opens after the player continues, then leads to the research tree", () => {
    const h = makeHud("TurnReportScene");
    h.schedule();
    h.tick();
    h.goTo("GalaxyMapScene");
    // Pending before the drain runs, so a dilemma cannot stack on the intro.
    expect(h.hud.rdIntroPending).toBe(true);
    h.tick();
    expect(intros).toHaveLength(1);
    expect(intros[0].canOpen()).toBe(true);

    h.drain.mockClear();
    intros[0].onDismiss();
    expect(h.hud.activeContentScene).toBe("TechTreeScene");
    expect(h.hud.rdIntroPending).toBe(false);
    expect(h.drain).toHaveBeenCalled();
  });

  it("parks again when the turn ends while portraits are still loading", () => {
    const h = makeHud("GalaxyMapScene");
    h.schedule();
    h.tick();
    h.goTo("SimPlaybackScene");
    expect(intros[0].canOpen()).toBe(false);
    intros[0].onBlocked();
    h.goTo("TurnReportScene");
    h.goTo("GalaxyMapScene");
    h.tick();
    expect(intros).toHaveLength(2);
  });

  it("never abandons playback or the report when it is dismissed", () => {
    for (const review of ["SimPlaybackScene", "TurnReportScene"]) {
      const h = makeHud("GalaxyMapScene");
      intros.length = 0;
      h.schedule();
      h.tick();
      h.hud.activeContentScene = review;
      intros[0].onDismiss();
      expect(h.hud.activeContentScene).toBe(review);
      expect(h.launched).not.toContain("TechTreeScene");
      expect(h.hud.rdIntroPending).toBe(false);
    }
  });
});
