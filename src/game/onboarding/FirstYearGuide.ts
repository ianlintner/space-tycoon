import type { GameState } from "../../data/types.ts";

/**
 * A single, non-blocking objective for the guided first year. The HUD renders
 * this inside its existing action-prompt chip; there is no modal, and at most
 * one objective is ever active.
 */
export interface FirstYearStep {
  /** Short, human-readable objective shown in the HUD chip. */
  label: string;
  /** Content scene the CTA jumps to. Always unlocked when the step is active. */
  targetScene:
    | "RoutesScene"
    | "ContractsScene"
    | "TechTreeScene"
    | "CompetitionScene"
    | "FinanceScene";
}

export interface FirstYearContext {
  /** True once the player has opened the Rivals tab during this session. */
  visitedRivals: boolean;
  /** True once the player dismissed the guide strip with ×. */
  dismissed: boolean;
}

/**
 * Decides whether a navigation attempt should consume the Q4 "scout Rivals"
 * objective. The latch is session-only and must be flipped only when the
 * Rivals tab is actually unlocked and the scene really went active — not on
 * any programmatic navigation request or a bail-out that never opens it.
 */
export function shouldMarkRivalsVisited(
  sceneName: string,
  unlockedNavTabs: readonly string[],
  sceneActive: boolean,
): boolean {
  return (
    sceneName === "CompetitionScene" &&
    sceneActive &&
    unlockedNavTabs.includes("rivals")
  );
}

function hasAvailableContracts(state: GameState): boolean {
  return (state.contracts ?? []).some((c) => c.status === "available");
}

/**
 * Resolve the one objective to show for the current turn, or `null` when the
 * guide is suppressed (dismissed, tutorial skipped, or past the first year).
 *
 * The resolver is deliberately pure: session-only UI flags live in the
 * caller, so no save-schema change is needed.
 */
export function getFirstYearStep(
  state: GameState,
  ctx: FirstYearContext,
): FirstYearStep | null {
  if (ctx.dismissed) return null;
  if (state.adviser?.tutorialSkipped) return null;
  if (state.turn > 4) return null;

  // Paused routes are inactive (FleetScene, AdviserEngine, TurnSimulator all
  // skip them), so they do not count toward the first-year route objectives.
  const routeCount = state.activeRoutes.filter((route) => !route.paused).length;
  const hasContracts = hasAvailableContracts(state);

  // Q1 — opening the first route is the tutorial's own hand-off point.
  if (routeCount === 0) {
    return {
      label: "Q1 Goal: Open your first freight route",
      targetScene: "RoutesScene",
    };
  }

  // Q2 — a second route or an available contract. Contracts only get their
  // own CTA when there is actually something to accept.
  if (routeCount === 1 && state.turn <= 2) {
    return {
      label: "Q2 Goal: Open a 2nd route or accept a contract",
      targetScene: hasContracts ? "ContractsScene" : "RoutesScene",
    };
  }

  // Q3 — research unlocks after Q2. An active/completed tech means the
  // player has already picked one, so move on.
  const tech = state.tech;
  const hasStartedResearch = Boolean(
    tech?.currentResearchId ||
    (tech?.completedTechIds?.length ?? 0) > 0 ||
    Object.keys(tech?.purchaseCount ?? {}).length > 0,
  );
  if (
    state.turn >= 2 &&
    state.turn <= 3 &&
    state.unlockedNavTabs.includes("research") &&
    !hasStartedResearch
  ) {
    return {
      label: "Q3 Goal: Pick your first Research tech",
      targetScene: "TechTreeScene",
    };
  }

  // Q4 — preset-aware: Sprint unlocks Rivals on turn 3/4; the slower
  // presets only unlock it on turn 5, so never point at a locked tab.
  if (state.turn >= 3 && state.turn <= 4) {
    if (state.unlockedNavTabs.includes("rivals") && !ctx.visitedRivals) {
      return {
        label: "Q4 Goal: Scout Rivals & plan your climb",
        targetScene: "CompetitionScene",
      };
    }
    return {
      label: "Q4 Goal: Expand routes or review Finances",
      targetScene: routeCount < 2 ? "RoutesScene" : "FinanceScene",
    };
  }

  return null;
}
