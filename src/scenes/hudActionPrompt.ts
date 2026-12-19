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
