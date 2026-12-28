import * as Phaser from "phaser";
import type { GameState } from "../data/types.ts";

/**
 * The floating action prompt belongs to the persistent HUD overlay, so it is
 * only meaningful while the galaxy map is the active content scene during
 * planning. Any other scene owns that screen region and must not be covered
 * by a stale cross-scene prompt.
 *
 * Quarter-review scenes and non-planning phases are excluded explicitly so a
 * guide or stale prompt can never interrupt playback or the turn report.
 */
export function shouldShowActionPrompt(
  activeContentScene: string,
  phase: GameState["phase"],
): boolean {
  if (phase !== "planning") return false;
  if (isQuarterReviewScene(activeContentScene)) return false;
  if (activeContentScene === "GameOverScene") return false;
  return activeContentScene === "GalaxyMapScene";
}

/**
 * Scenes that make up the end-of-quarter flow (playback, then report). A story
 * beat must never open over them or navigate away from them: leaving playback
 * early abandons the quarter hand-off, and leaving the report skips results
 * the player cannot reopen.
 */
export function isQuarterReviewScene(sceneKey: string): boolean {
  return sceneKey === "SimPlaybackScene" || sceneKey === "TurnReportScene";
}

/**
 * Phaser scene lifecycle status (from `src/scene/const.js`). A scene is safe to
 * touch between PENDING and SHUTDOWN — this includes CREATING, so helpers
 * called from `create()` still work. Once the Scene Manager shuts a scene down,
 * its DisplayList has destroyed every child; touching a destroyed Text crashes
 * inside `Frame.updateUVs`.
 */
const SCENE_STATUS_PENDING = Phaser.Scenes.PENDING;
const SCENE_STATUS_SHUTDOWN = Phaser.Scenes.SHUTDOWN;

export function isLiveHudSceneStatus(status: number): boolean {
  return status > SCENE_STATUS_PENDING && status < SCENE_STATUS_SHUTDOWN;
}

/**
 * A stopped HUD keeps its Scene instance while Phaser destroys its display
 * objects. Touching a destroyed Text (setText/setLabelColor) crashes in
 * `Frame.updateUVs` because its canvas texture frame is gone. Content scenes
 * can call back into `switchContentScene()` after the HUD has been stopped
 * (e.g. the E2E scene driver stops every scene before starting the target),
 * so shared HUD helpers must check liveness first.
 *
 * Object-level check retained as a second line of defence for a widget that
 * is re-parented or torn down while its scene is still live.
 */
export function isLiveHudLabel(
  label: { scene?: unknown; isDestroyed?: boolean } | undefined,
  hudScene: unknown,
): boolean {
  return Boolean(label?.scene === hudScene && !label?.isDestroyed);
}
