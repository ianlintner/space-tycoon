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

/**
 * Opting out of the tutorial is persisted by the new-game setup checkbox as
 * `sft-tutorial-disabled`; the in-game "Skip intro" choice sets
 * `adviser.tutorialSkipped`. Both mean "the player does not want the guided
 * flow", so the guide stays silent for either path instead of depending on
 * which skip route was taken.
 */
function isTutorialOptedOut(state: GameState): boolean {
  if (state.adviser?.tutorialSkipped) return true;
  try {
    return Boolean(
      typeof localStorage !== "undefined" &&
      localStorage.getItem("sft-tutorial-disabled"),
    );
  } catch {
    return false;
  }
}

/**
 * The Contracts tab must be unlocked before its CTA is offered: the tab
 * unlocks when the first contract is offered, so an available contract alone
 * is not enough to point the player there.
 */
function hasContractsTab(state: GameState): boolean {
  return state.unlockedNavTabs.includes("contracts");
}

/** True when the player has an *available* contract to accept. */
function hasOpenContractOffer(state: GameState): boolean {
  return (state.contracts ?? []).some(
    (c) => c.status === "available" && !c.aiCompanyId && !c.linkedRouteId,
  );
}

/**
 * Has the player already fulfilled the contract half of Q2 — is any unpaused
 * route in the network tied to an active contract? A contract's own
 * auto-linked route on another route fulfils Q2, so the guide moves on even
 * with a single route in the network.
 */
function hasActiveContractRoute(state: GameState): boolean {
  const linked = new Set(
    (state.contracts ?? [])
      .filter((c) => c.status === "active" && c.linkedRouteId)
      .map((c) => c.linkedRouteId as string),
  );
  if (linked.size === 0) return false;
  return state.activeRoutes.some(
    (route) => !route.paused && linked.has(route.id),
  );
}

/**
 * Q2 is satisfied once the player has done the work: two or more routes, an
 * active contract, or a contract already completed. `routes` counts unpaused
 * routes only (paused routes draw no capacity anywhere else).
 */
function isQ2Satisfied(state: GameState, routes: number): boolean {
  if (routes >= 2) return true;
  if (hasActiveContractRoute(state)) return true;
  return (state.contracts ?? []).some((c) => c.status === "completed");
}

function hasStartedResearch(state: GameState): boolean {
  const tech = state.tech;
  return Boolean(
    tech?.currentResearchId ||
    (tech?.completedTechIds?.length ?? 0) > 0 ||
    Object.keys(tech?.purchaseCount ?? {}).length > 0,
  );
}

/**
 * Resolve the one objective to show for the current turn, or `null` when the
 * guide is suppressed (dismissed, tutorial skipped/disabled, or past the
 * first year).
 *
 * The resolver is deliberately pure: session-only UI flags live in the
 * caller, so no save-schema change is needed.
 *
 * Each rule only fires while its quarter is actually reachable, and every CTA
 * targets a tab that is unlocked in the current state. The first rule that
 * matches wins, so an earlier quarter can never preempt a later one:
 *   - Q1 Turn 1, zero unpaused routes → open your first freight route.
 *   - Q2 Turn 1–2, one route, Q2 not yet satisfied → a second route or an
 *     available contract (Contracts only when that tab is unlocked).
 *   - Q3 Turn 2–3, research unlocked and nothing researched yet → Tech Tree.
 *   - Q4 Turn 3–4: Sprint's unlocked Rivals tab first (`CompetitionScene`),
 *     otherwise the expand-or-Finances fallback (`RoutesScene` / `FinanceScene`).
 */
export function getFirstYearStep(
  state: GameState,
  ctx: FirstYearContext,
): FirstYearStep | null {
  if (ctx.dismissed) return null;
  if (isTutorialOptedOut(state)) return null;
  if (state.turn > 4) return null;

  // Paused routes are inactive (FleetScene, AdviserEngine, TurnSimulator all
  // skip them), so they do not count toward the first-year route objectives.
  const routes = state.activeRoutes.filter((route) => !route.paused).length;

  // Q1 — opening the first route is the tutorial's own hand-off point, and it
  // is only the active objective on turn 1. A player who is still route-less
  // later in the year falls through to the quarter that is actually next.
  if (state.turn === 1 && routes === 0) {
    return {
      label: "Q1 Goal: Open your first freight route",
      targetScene: "RoutesScene",
    };
  }

  // Q2 — one route, Q2 not yet satisfied. Contracts is only a valid CTA when
  // the tab is unlocked and there is an offer to accept; Routes is always
  // available, so that is the safe fallback.
  if (state.turn <= 2 && routes === 1 && !isQ2Satisfied(state, routes)) {
    const contractsReady =
      hasContractsTab(state) && hasOpenContractOffer(state);
    return {
      label: "Q2 Goal: Open a 2nd route or accept a contract",
      targetScene: contractsReady ? "ContractsScene" : "RoutesScene",
    };
  }

  // Q3 — research unlocks after Q2. An active/completed tech means the
  // player has already picked one, so move on.
  if (
    state.turn >= 2 &&
    state.turn <= 3 &&
    state.unlockedNavTabs.includes("research") &&
    !hasStartedResearch(state)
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
      targetScene: routes < 2 ? "RoutesScene" : "FinanceScene",
    };
  }

  return null;
}
