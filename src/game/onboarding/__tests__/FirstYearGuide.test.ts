import { describe, it, expect } from "vitest";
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

function makeRoute(id: string): ActiveRoute {
  return {
    id,
    originPlanetId: "p1",
    destinationPlanetId: "p2",
    distance: 10,
    cargoType: CargoType.Food,
  };
}

function makeContract(): Contract {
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
  };
}

const context = { visitedRivals: false, dismissed: false };
const withTabs = (tabs: NavTabId[]): NavTabId[] => tabs;

describe("getFirstYearStep", () => {
  it("Q1: no routes opens the freight-route objective", () => {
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

  it("Q2: an available contract redirects to Contracts", () => {
    const step = getFirstYearStep(
      makeState({
        turn: 2,
        activeRoutes: [makeRoute("r1")],
        contracts: [makeContract()],
      }),
      context,
    );
    expect(step?.targetScene).toBe("ContractsScene");
  });

  it("Q3: research unlocked with no tech points at the tech tree", () => {
    const step = getFirstYearStep(
      makeState({
        turn: 2,
        activeRoutes: [makeRoute("r1"), makeRoute("r2")],
        unlockedNavTabs: withTabs(["map", "routes", "research", "finance"]),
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
      unlockedNavTabs: withTabs(["map", "routes", "research", "finance"]),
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
        unlockedNavTabs: withTabs(["map", "routes", "rivals", "finance"]),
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
        unlockedNavTabs: withTabs(["map", "routes", "rivals", "finance"]),
      }),
      { visitedRivals: true, dismissed: false },
    );
    expect(step?.targetScene).toBe("FinanceScene");
  });

  it("Quick Q4: rivals remains locked and is never targeted", () => {
    const state = makeState({
      turn: 4,
      activeRoutes: [makeRoute("r1"), makeRoute("r2")],
      unlockedNavTabs: withTabs(["map", "routes", "finance"]),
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
        unlockedNavTabs: withTabs(["map", "routes", "finance"]),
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

  it("does not count paused routes toward the first-year objectives", () => {
    // Paused routes draw no capacity anywhere else; a player whose only
    // route is paused still needs the Q1 hand-off, not Q2/Q4 fallback.
    const onlyPaused = makeState({
      turn: 2,
      activeRoutes: [{ ...makeRoute("r1"), paused: true }],
    });
    expect(getFirstYearStep(onlyPaused, context)).toEqual({
      label: "Q1 Goal: Open your first freight route",
      targetScene: "RoutesScene",
    });

    const mixed = makeState({
      turn: 4,
      activeRoutes: [makeRoute("r1"), { ...makeRoute("r2"), paused: true }],
      unlockedNavTabs: withTabs(["map", "routes", "finance"]),
    });
    // One active route (the paused one is ignored) → Q2-style count, so the
    // Q4 fallback keeps the CTA on Routes instead of Finances.
    expect(getFirstYearStep(mixed, context)?.targetScene).toBe("RoutesScene");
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
