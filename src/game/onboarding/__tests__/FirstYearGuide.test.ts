import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type {
  GameState,
  ActiveRoute,
  Contract,
  NavTabId,
} from "../../../data/types.ts";
import {
  CargoType,
  ContractType,
  ContractStatus,
} from "../../../data/types.ts";
import { initAdviserState } from "../../adviser/AdviserEngine.ts";
import {
  getFirstYearStep,
  shouldMarkRivalsVisited,
} from "../FirstYearGuide.ts";

function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    seed: 7,
    turn: 1,
    maxTurns: 20,
    phase: "planning",
    cash: 100000,
    loans: [],
    reputation: 50,
    companyName: "Test Corp",
    ceoName: "Commander",
    ceoPortrait: { portraitId: "ceo-01", category: "human" },
    gameSize: "sprint",
    galaxyShape: "spiral",
    playerEmpireId: "empire-1",
    galaxy: { sectors: [], empires: [], systems: [], planets: [] },
    activeRoutes: [],
    market: { fuelPrice: 12, fuelTrend: "stable", planetMarkets: {} },
    aiCompanies: [],
    activeEvents: [],
    history: [],
    storyteller: {
      playerHealthScore: 50,
      headwindBias: 0,
      turnsInDebt: 0,
      consecutiveProfitTurns: 0,
      turnsSinceLastDecision: 0,
    },
    adviser: initAdviserState(),
    score: 0,
    gameOver: false,
    gameOverReason: null,
    routeSlots: 4,
    localRouteSlots: 2,
    unlockedEmpireIds: [],
    contracts: [],
    tech: {
      researchPoints: 0,
      completedTechIds: [],
      purchaseCount: {},
      queue: [],
      currentResearchId: null,
      researchProgress: 0,
      committedBranches: [],
    },
    empireTradePolicies: {},
    interEmpireCargoLocks: [],
    stationHub: null,
    saveVersion: 6,
    actionPoints: { current: 2, max: 2 },
    turnBrief: [],
    pendingChoiceEvents: [],
    activeEventChains: [],
    captains: [],
    routeMarket: [],
    researchEvents: [],
    unlockedNavTabs: ["map", "routes", "finance"],
    reputationTier: "unknown",
    ...overrides,
  } as GameState;
}

function makeRoute(
  id: string,
  overrides: Partial<ActiveRoute> = {},
): ActiveRoute {
  return {
    id,
    originPlanetId: "p1",
    destinationPlanetId: "p2",
    distance: 10,
    cargoType: CargoType.Food,
    ...overrides,
  };
}

function makeContract(overrides: Partial<Contract> = {}): Contract {
  return {
    id: "c1",
    type: ContractType.TradeAlliance,
    targetEmpireId: null,
    originPlanetId: "p1",
    destinationPlanetId: "p2",
    cargoType: CargoType.Food,
    durationTurns: 4,
    turnsRemaining: 4,
    rewardCash: 1000,
    rewardReputation: 1,
    rewardResearchPoints: 0,
    rewardTariffReduction: null,
    depositPaid: 0,
    status: ContractStatus.Available,
    linkedRouteId: null,
    turnsInactive: 0,
    ...overrides,
  };
}

const context = { visitedRivals: false, dismissed: false };

/**
 * The suite runs in a plain Node environment where `localStorage` does not
 * exist; the resolver reads the setup checkbox's persisted opt-out key. A tiny
 * in-memory stub keeps the test honest about both storage states.
 */
function installStorageStub(): void {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
}

function uninstallStorageStub(): void {
  delete (globalThis as { localStorage?: unknown }).localStorage;
}

/** Mirror of the game's short-run nav unlock schedule (maxTurns <= 10). */
function navTabsFor(turn: number, maxTurns: number): NavTabId[] {
  const tabs: NavTabId[] = ["map", "routes", "finance"];
  if (maxTurns <= 10) {
    if (turn >= 2) tabs.push("research");
    if (turn >= 3) tabs.push("rivals", "hub", "market");
  } else {
    if (turn >= 3) tabs.push("research");
    if (turn >= 5) tabs.push("rivals", "hub", "market");
  }
  return tabs;
}

beforeEach(() => {
  installStorageStub();
  localStorage.removeItem("sft-tutorial-disabled");
});
afterEach(() => {
  localStorage.removeItem("sft-tutorial-disabled");
  uninstallStorageStub();
});

describe("getFirstYearStep", () => {
  it("Q1: no routes on turn 1 opens the freight-route objective", () => {
    const step = getFirstYearStep(makeState({ turn: 1 }), context);
    expect(step).toEqual({
      label: "Q1 Goal: Open your first freight route",
      targetScene: "RoutesScene",
    });
  });

  it("Q2: one route with no contracts points at Routes", () => {
    const step = getFirstYearStep(
      makeState({ turn: 1, activeRoutes: [makeRoute("r1")] }),
      context,
    );
    expect(step).toEqual({
      label: "Q2 Goal: Open a 2nd route or accept a contract",
      targetScene: "RoutesScene",
    });
  });

  it("Q2: an available contract with an unlocked Contracts tab redirects to Contracts", () => {
    const step = getFirstYearStep(
      makeState({
        turn: 2,
        activeRoutes: [makeRoute("r1")],
        contracts: [makeContract()],
        unlockedNavTabs: ["map", "routes", "finance", "contracts"],
      }),
      context,
    );
    expect(step?.targetScene).toBe("ContractsScene");
  });

  it("Q2: never targets Contracts while the tab is locked", () => {
    // A contract exists (unlock is evaluated at end of turn), but the
    // Contracts tab is not in unlockedNavTabs yet. The CTA must stay on Routes.
    const state = makeState({
      turn: 1,
      activeRoutes: [makeRoute("r1")],
      contracts: [makeContract()],
      unlockedNavTabs: ["map", "routes", "finance"],
    });
    const step = getFirstYearStep(state, context);
    expect(step?.targetScene).toBe("RoutesScene");
    expect(state.unlockedNavTabs).not.toContain("contracts");
  });

  it("Q2: an enabled-only contract disappears once its tab unlocks", () => {
    const state = makeState({
      turn: 2,
      activeRoutes: [makeRoute("r1")],
      contracts: [makeContract()],
      unlockedNavTabs: ["map", "routes", "finance", "contracts"],
    });
    expect(getFirstYearStep(state, context)?.targetScene).toBe(
      "ContractsScene",
    );
  });

  it("Q2: a route already tied to an active contract counts as fulfilled", () => {
    const activeContract = makeContract({
      id: "c1",
      status: ContractStatus.Active,
      linkedRouteId: "r1",
    });
    const state = makeState({
      turn: 2,
      activeRoutes: [makeRoute("r1")],
      contracts: [activeContract],
      unlockedNavTabs: ["map", "routes", "finance", "contracts"],
    });
    const step = getFirstYearStep(state, context);
    // Q2 is done → falls through to Q3 (research unlocked on turn 2 in a
    // short game) instead of repeating the Q2 prompt.
    expect(step?.label).not.toBe(
      "Q2 Goal: Open a 2nd route or accept a contract",
    );
  });

  it("Q3: research unlocked with no tech picked points at the tech tree", () => {
    const step = getFirstYearStep(
      makeState({
        turn: 2,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: ["map", "routes", "research", "finance"],
      }),
      context,
    );
    expect(step).toEqual({
      label: "Q3 Goal: Pick your first Research tech",
      targetScene: "TechTreeScene",
    });
  });

  it("Q3: an active tech suppresses the research objective", () => {
    const state = makeState({
      turn: 3,
      activeRoutes: [makeRoute("r1"), makeRoute("r2")],
      unlockedNavTabs: ["map", "routes", "research", "finance"],
    });
    state.tech.currentResearchId = "tech-a";
    const step = getFirstYearStep(state, context);
    expect(step?.targetScene).not.toBe("TechTreeScene");
  });

  it("Sprint Q4: unlocked rivals sends the player to CompetitionScene", () => {
    const step = getFirstYearStep(
      makeState({
        turn: 3,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: ["map", "routes", "rivals", "finance"],
      }),
      context,
    );
    expect(step).toEqual({
      label: "Q4 Goal: Scout Rivals & plan your climb",
      targetScene: "CompetitionScene",
    });
  });

  it("Sprint Q4: visiting rivals advances to an unlocked fallback", () => {
    const step = getFirstYearStep(
      makeState({
        turn: 4,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: ["map", "routes", "rivals", "finance"],
      }),
      { visitedRivals: true, dismissed: false },
    );
    expect(step?.targetScene).toBe("FinanceScene");
  });

  it("Sprint Q4: an empty route network on turn 3 still reaches the Rivals objective", () => {
    // The Q4 step must not be preempted by a Q1-style "open your first route"
    // prompt; Q1 (Turn 1, zero routes) is the only place Q1 is active.
    const step = getFirstYearStep(
      makeState({
        turn: 4,
        activeRoutes: [],
        unlockedNavTabs: ["map", "routes", "rivals", "finance"],
      }),
      context,
    );
    expect(step).toEqual({
      label: "Q4 Goal: Scout Rivals & plan your climb",
      targetScene: "CompetitionScene",
    });
  });

  it("Quick Q4: rivals remains locked and is never targeted", () => {
    const state = makeState({
      turn: 4,
      activeRoutes: [makeRoute("r1"), makeRoute("r2")],
      unlockedNavTabs: ["map", "routes", "finance"],
    });
    const step = getFirstYearStep(state, context);
    expect(step?.label).toBe("Q4 Goal: Expand routes or review Finances");
    expect(step?.targetScene).toBe("FinanceScene");
    expect(state.unlockedNavTabs).not.toContain("rivals");
  });

  it("Quick Q4: fewer than two routes keeps the CTA on Routes", () => {
    const step = getFirstYearStep(
      makeState({
        turn: 4,
        activeRoutes: [makeRoute("r1")],
        unlockedNavTabs: ["map", "routes", "finance"],
      }),
      context,
    );
    expect(step?.targetScene).toBe("RoutesScene");
  });

  it("suppresses the guide when dismissed, skipped, or past turn 4", () => {
    const state = makeState({ turn: 2 });
    expect(getFirstYearStep(state, { ...context, dismissed: true })).toBeNull();

    state.adviser.tutorialSkipped = true;
    expect(getFirstYearStep(state, context)).toBeNull();

    expect(getFirstYearStep(makeState({ turn: 5 }), context)).toBeNull();
  });

  it("suppresses the guide when the new-game setup checkbox disabled the tutorial", () => {
    localStorage.setItem("sft-tutorial-disabled", "1");
    expect(getFirstYearStep(makeState({ turn: 1 }), context)).toBeNull();
  });

  it("does not count paused routes toward the first-year objectives", () => {
    // Paused routes draw no capacity anywhere else; a player whose only
    // route is paused still needs the Q1 hand-off on turn 1.
    const onlyPaused = makeState({
      turn: 1,
      activeRoutes: [{ ...makeRoute("r1"), paused: true }],
    });
    expect(getFirstYearStep(onlyPaused, context)).toEqual({
      label: "Q1 Goal: Open your first freight route",
      targetScene: "RoutesScene",
    });

    const mixed = makeState({
      turn: 4,
      activeRoutes: [makeRoute("r1"), { ...makeRoute("r2"), paused: true }],
      unlockedNavTabs: ["map", "routes", "finance"],
    });
    // One active route (the paused one is ignored) → the Q4 fallback keeps
    // the CTA on Routes instead of Finances.
    expect(getFirstYearStep(mixed, context)?.targetScene).toBe("RoutesScene");
  });

  it("walks a fresh Sprint game Q1 → Q4 through unlocked scenes only", () => {
    // Turn 1: zero routes → Q1 Routes.
    let state = makeState({ turn: 1, unlockedNavTabs: navTabsFor(1, 10) });
    expect(getFirstYearStep(state, context)?.targetScene).toBe("RoutesScene");

    // Turn 1 after the first route: Q2, with an unlocked Contracts tab and
    // an offer available.
    state = makeState({
      turn: 1,
      activeRoutes: [makeRoute("r1")],
      contracts: [makeContract()],
      unlockedNavTabs: [...navTabsFor(1, 10), "contracts"],
    });
    expect(getFirstYearStep(state, context)?.targetScene).toBe(
      "ContractsScene",
    );

    // Turn 2: two routes, research unlocked, nothing researched → Q3.
    state = makeState({
      turn: 2,
      activeRoutes: [makeRoute("r1"), makeRoute("r2")],
      unlockedNavTabs: navTabsFor(2, 10),
    });
    expect(getFirstYearStep(state, context)).toEqual({
      label: "Q3 Goal: Pick your first Research tech",
      targetScene: "TechTreeScene",
    });

    // Turn 3: research done, rivals unlocked → Q4 Scout Rivals.
    state = makeState({
      turn: 3,
      activeRoutes: [makeRoute("r1"), makeRoute("r2")],
      unlockedNavTabs: navTabsFor(3, 10),
    });
    state.tech.currentResearchId = "tech-a";
    const q4 = getFirstYearStep(state, context);
    expect(q4).toEqual({
      label: "Q4 Goal: Scout Rivals & plan your climb",
      targetScene: "CompetitionScene",
    });
    expect(state.unlockedNavTabs).toContain("rivals");

    // Turn 4 after the visit → fallback to Finances.
    state = makeState({
      turn: 4,
      activeRoutes: [makeRoute("r1"), makeRoute("r2")],
      unlockedNavTabs: navTabsFor(4, 10),
    });
    expect(
      getFirstYearStep(state, { ...context, visitedRivals: true }),
    ).toEqual({
      label: "Q4 Goal: Expand routes or review Finances",
      targetScene: "FinanceScene",
    });

    // Turn 5 → the guide is done.
    expect(
      getFirstYearStep(
        makeState({ turn: 5, unlockedNavTabs: navTabsFor(5, 10) }),
        context,
      ),
    ).toBeNull();
  });

  it("walks a fresh Quick game Q1 → Q4 without ever pointing at a locked tab", () => {
    const MAX_TURNS = 20;
    const unlocked = (turn: number): NavTabId[] => navTabsFor(turn, MAX_TURNS);

    // Turn 1, no routes → Q1.
    let state = makeState({
      turn: 1,
      maxTurns: MAX_TURNS,
      unlockedNavTabs: unlocked(1),
    });
    expect(getFirstYearStep(state, context)?.targetScene).toBe("RoutesScene");

    // Turn 1, one route, contract present but Contracts tab not unlocked yet
    // in a Quick game.
    state = makeState({
      turn: 1,
      maxTurns: MAX_TURNS,
      activeRoutes: [makeRoute("r1")],
      contracts: [makeContract()],
      unlockedNavTabs: unlocked(1),
    });
    const q2 = getFirstYearStep(state, context);
    expect(q2?.targetScene).toBe("RoutesScene");
    expect(unlocked(1)).not.toContain("contracts");

    // Turn 2: two routes, research not yet unlocked in Quick → no tech step.
    state = makeState({
      turn: 2,
      maxTurns: MAX_TURNS,
      activeRoutes: [makeRoute("r1"), makeRoute("r2")],
      unlockedNavTabs: unlocked(2),
    });
    const turn2Step = getFirstYearStep(state, context);
    expect(turn2Step?.targetScene).not.toBe("TechTreeScene");

    // Turn 3: research unlocks on turn 3 in a long game → Q3.
    state = makeState({
      turn: 3,
      maxTurns: MAX_TURNS,
      activeRoutes: [makeRoute("r1"), makeRoute("r2")],
      unlockedNavTabs: unlocked(3),
    });
    expect(getFirstYearStep(state, context)).toEqual({
      label: "Q3 Goal: Pick your first Research tech",
      targetScene: "TechTreeScene",
    });

    // Turn 4: rivals is still locked (unlocks on turn 5) → never Rivals.
    state.tech.currentResearchId = "tech-a";
    const q4 = getFirstYearStep(state, context);
    expect(q4?.label).toBe("Q4 Goal: Expand routes or review Finances");
    expect(q4?.targetScene).toBe("FinanceScene");
    expect(unlocked(4)).not.toContain("rivals");
  });

  it("Sprint and Quick paths only ever point at an unlocked scene", () => {
    // Every step's target tab must be in unlockedNavTabs for the same state.
    const cases: GameState[] = [
      makeState({ turn: 1, unlockedNavTabs: navTabsFor(1, 10) }),
      makeState({
        turn: 1,
        activeRoutes: [makeRoute("r1")],
        contracts: [makeContract()],
        unlockedNavTabs: [...navTabsFor(1, 10), "contracts"],
      }),
      makeState({
        turn: 2,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: navTabsFor(2, 10),
      }),
      makeState({
        turn: 3,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: navTabsFor(3, 10),
      }),
      makeState({
        turn: 4,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: navTabsFor(4, 10),
      }),
      makeState({
        turn: 4,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        maxTurns: 20,
        unlockedNavTabs: navTabsFor(4, 20),
      }),
    ];
    const tabByScene: Record<string, NavTabId> = {
      RoutesScene: "routes",
      FinanceScene: "finance",
      TechTreeScene: "research",
      CompetitionScene: "rivals",
      ContractsScene: "contracts",
    };
    for (const state of cases) {
      const step = getFirstYearStep(state, context);
      if (!step) continue;
      expect(
        state.unlockedNavTabs,
        `${step.label} → ${step.targetScene}`,
      ).toContain(tabByScene[step.targetScene]);
    }
  });

  it("every step label fits the 360px prompt chip (<= 46 chars)", () => {
    // The chip is fixed 360 virtual px wide with the CTA and dismiss controls
    // taking ~90px; the label wraps to two lines at the caption size in a
    // much narrower box than the old 1,008px width. Every label must be able
    // to wrap inside that box without pushing the controls off-chip.
    const states: GameState[] = [
      makeState({ turn: 1 }),
      makeState({ turn: 1, activeRoutes: [makeRoute("r1")] }),
      makeState({
        turn: 2,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: ["map", "routes", "research", "finance"],
      }),
      makeState({
        turn: 3,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: ["map", "routes", "rivals", "finance"],
      }),
      makeState({
        turn: 4,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: ["map", "routes", "finance"],
      }),
    ];
    for (const state of states) {
      const step = getFirstYearStep(state, context);
      if (!step) continue;
      expect(step.label.length).toBeLessThanOrEqual(46);
    }
  });
});

describe("shouldMarkRivalsVisited", () => {
  const unlocked = ["map", "routes", "rivals", "finance"];
  const locked = ["map", "routes", "finance"];

  it("marks only an active, unlocked CompetitionScene", () => {
    expect(shouldMarkRivalsVisited("CompetitionScene", unlocked, true)).toBe(
      true,
    );
  });

  it("ignores navigation requests that did not actually open the scene", () => {
    expect(shouldMarkRivalsVisited("CompetitionScene", unlocked, false)).toBe(
      false,
    );
  });

  it("ignores locked rivals tabs and unrelated scenes", () => {
    expect(shouldMarkRivalsVisited("CompetitionScene", locked, true)).toBe(
      false,
    );
    expect(shouldMarkRivalsVisited("RoutesScene", unlocked, true)).toBe(false);
  });
});
