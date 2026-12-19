import type { GameState } from "../data/types.ts";

/**
 * The floating action prompt belongs to the persistent HUD overlay, so it is
 * only meaningful while the galaxy map is the active content scene during
 * planning. Any other scene owns that screen region and must not be covered
 * by a stale cross-scene prompt.
 */
export function shouldShowActionPrompt(
  activeContentScene: string,
  phase: GameState["phase"],
): boolean {
  return activeContentScene === "GalaxyMapScene" && phase === "planning";
}

/**
 * A stopped HUD keeps its Scene instance while Phaser destroys its display
 * objects. Touching a destroyed Text (setText/setLabelColor) crashes in
 * `Frame.updateUVs` because its canvas texture frame is gone. Content scenes
 * can call back into `switchContentScene()` after the HUD has been stopped
 * (e.g. the E2E scene driver stops every scene before starting the target),
 * so shared HUD helpers must check liveness first.
 */
export function isLiveHudLabel(
  label: { scene?: unknown; isDestroyed?: boolean } | undefined,
  hudScene: unknown,
): boolean {
  return Boolean(label?.scene === hudScene && !label?.isDestroyed);
}
