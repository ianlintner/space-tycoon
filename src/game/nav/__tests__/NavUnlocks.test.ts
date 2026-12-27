import { describe, it, expect } from "vitest";
import { evaluateNavUnlocks, getNewlyUnlockedTabs } from "../NavUnlocks.ts";
import type { GameState, NavTabId } from "../../../data/types.ts";

// ---------------------------------------------------------------------------
// Minimal GameState factory — only the fields NavUnlocks.ts touches
// ---------------------------------------------------------------------------
function makeState(
  overrides: Partial<
    Pick<
      GameState,
      | "turn"
      | "maxTurns"
      | "gameSize"
      | "unlockedNavTabs"
      | "contracts"
      | "unlockedEmpireIds"
      | "stationHub"
    >
  > = {},
): GameState {
  return {
    // Required fields with safe defaults
    seed: 1,
    turn: 1,
    maxTurns: 45,
    phase: "planning",
    gameSize: "standard",
    galaxyShape: "spiral",
    cash: 100000,
    loans: [],
    reputation: 50,
    companyName: "Test Co",
    ceoName: "Commander",
    ceoPortrait: { portraitId: "ceo-01", category: "human" },
    playerEmpireId: "empire-1",
    galaxy: { sectors: [], empires: [], systems: [], planets: [] },
    activeRoutes: [],
    market: { fuelPrice: 10, fuelTrend: "stable", planetMarkets: {} },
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
    adviser: {
      tutorialStepIndex: 0,
      tutorialComplete: false,
      tutorialSkipped: false,
      pendingMessages: [],
      shownMessageIds: [],
      secretRevealed: false,
      statsAdviserSaved: 0,
      statsAdviserHindered: 0,
      rdChiefId: "voss",
      rdIntroComplete: false,
    },
    score: 0,
    gameOver: false,
    gameOverReason: null,
    routeSlots: 3,
    unlockedEmpireIds: [],
    contracts: [],
    tech: {
      researchPoints: 0,
      completedTechIds: [],
      currentResearchId: null,
      researchProgress: 0,
      purchaseCount: {},
      queue: [],
      committedBranches: [],
    },
    empireTradePolicies: {},
    interEmpireCargoLocks: [],
    hyperlanes: [],
    borderPorts: [],
    diplomaticRelations: [],
    hyperlaneDensity: "medium",
    stationHub: null,
    saveVersion: 6,
    actionPoints: { current: 2, max: 2 },
    turnBrief: [],
    pendingChoiceEvents: [],
    activeEventChains: [],
    captains: [],
    routeMarket: [],
    researchEvents: [],
    unlockedNavTabs: ["map", "routes", "fleet", "finance"],
    reputationTier: "unknown",
    localRouteSlots: 2,
    // Apply overrides
    ...overrides,
  } as GameState;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("evaluateNavUnlocks", () => {
  it("a 10-quarter run (maxTurns <= 10) unlocks research at turn 2 and rivals/hub/market at turn 3", () => {
    const t1 = evaluateNavUnlocks(
      makeState({ gameSize: "sprint", maxTurns: 10, turn: 1 }),
    );
    expect(t1).not.toContain("research");
    expect(t1).not.toContain("rivals");

    const t2 = evaluateNavUnlocks(
      makeState({ gameSize: "sprint", maxTurns: 10, turn: 2 }),
    );
    expect(t2).toContain("research");
    expect(t2).not.toContain("rivals");

    const t3 = evaluateNavUnlocks(
      makeState({ gameSize: "sprint", maxTurns: 10, turn: 3 }),
    );
    for (const tab of ["research", "rivals", "hub", "market"] as NavTabId[]) {
      expect(t3).toContain(tab);
    }
  });

  it("keys the early unlocks on maxTurns <= 10, not on the preset", () => {
    // A 10-quarter Standard game gets the same accelerated schedule...
    const standardShort = evaluateNavUnlocks(
      makeState({ gameSize: "standard", maxTurns: 10, turn: 3 }),
    );
    for (const tab of ["research", "rivals", "hub", "market"] as NavTabId[]) {
      expect(standardShort).toContain(tab);
    }
    // ...and a Sprint extended past 10 quarters does not.
    const sprintLong = evaluateNavUnlocks(
      makeState({ gameSize: "sprint", maxTurns: 45, turn: 3 }),
    );
    expect(sprintLong).toContain("research"); // legacy: research at turn 3
    expect(sprintLong).not.toContain("rivals"); // legacy: rivals at turn 5
    const sprintLongT5 = evaluateNavUnlocks(
      makeState({ gameSize: "sprint", maxTurns: 45, turn: 5 }),
    );
    expect(sprintLongT5).toContain("rivals");
  });

  it("preserves the original unlock schedule for maxTurns > 10", () => {
    const t2 = evaluateNavUnlocks(makeState({ maxTurns: 25, turn: 2 }));
    expect(t2).not.toContain("research");
    const t3 = evaluateNavUnlocks(makeState({ maxTurns: 25, turn: 3 }));
    expect(t3).toContain("research");
    expect(t3).not.toContain("rivals");
    const t5 = evaluateNavUnlocks(makeState({ maxTurns: 25, turn: 5 }));
    for (const tab of ["rivals", "hub", "market"] as NavTabId[]) {
      expect(t5).toContain(tab);
    }
  });
  it("turn=1 only shows always-visible tabs", () => {
    const result = evaluateNavUnlocks(makeState({ turn: 1 }));
    const expected: NavTabId[] = ["map", "routes", "fleet", "finance"];
    // All always-visible are present
    for (const tab of expected) {
      expect(result).toContain(tab);
    }
    // Locked tabs are absent
    const locked: NavTabId[] = [
      "contracts",
      "market",
      "research",
      "empires",
      "rivals",
      "hub",
    ];
    for (const tab of locked) {
      expect(result).not.toContain(tab);
    }
  });

  it("turn=3 adds research tab", () => {
    const result = evaluateNavUnlocks(makeState({ turn: 3 }));
    expect(result).toContain("research");
    // But rivals/hub/market still locked
    expect(result).not.toContain("rivals");
    expect(result).not.toContain("hub");
    expect(result).not.toContain("market");
  });

  it("turn=5 adds rivals, hub, and market tabs", () => {
    const result = evaluateNavUnlocks(makeState({ turn: 5 }));
    expect(result).toContain("research");
    expect(result).toContain("rivals");
    expect(result).toContain("hub");
    expect(result).toContain("market");
  });

  it("turn=10 still has all turn-gated tabs", () => {
    const result = evaluateNavUnlocks(makeState({ turn: 10 }));
    expect(result).toContain("research");
    expect(result).toContain("rivals");
    expect(result).toContain("hub");
    expect(result).toContain("market");
  });

  it("adds empires tab when 2+ empires are unlocked", () => {
    const result = evaluateNavUnlocks(
      makeState({ unlockedEmpireIds: ["empire-a", "empire-b"] }),
    );
    expect(result).toContain("empires");
  });

  it("does NOT add empires tab when fewer than 2 empires unlocked", () => {
    const resultZero = evaluateNavUnlocks(makeState({ unlockedEmpireIds: [] }));
    expect(resultZero).not.toContain("empires");

    const resultOne = evaluateNavUnlocks(
      makeState({ unlockedEmpireIds: ["empire-a"] }),
    );
    expect(resultOne).not.toContain("empires");
  });

  it("adds contracts tab when at least one contract exists", () => {
    const contract = {
      id: "c1",
      type: "passengerFerry" as const,
      targetEmpireId: null,
      originPlanetId: "p1",
      destinationPlanetId: "p2",
      cargoType: "passengers" as const,
      durationTurns: 5,
      turnsRemaining: 5,
      rewardCash: 10000,
      rewardReputation: 5,
      rewardResearchPoints: 0,
      rewardTariffReduction: null,
      depositPaid: 0,
      status: "available" as const,
      linkedRouteId: null,
      turnsInactive: 0,
    };
    const result = evaluateNavUnlocks(makeState({ contracts: [contract] }));
    expect(result).toContain("contracts");
  });

  it("does NOT add contracts tab when contracts array is empty", () => {
    const result = evaluateNavUnlocks(makeState({ contracts: [] }));
    expect(result).not.toContain("contracts");
  });

  it("always-visible tabs are included even if unlockedNavTabs starts empty", () => {
    const result = evaluateNavUnlocks(
      makeState({ unlockedNavTabs: [] as NavTabId[] }),
    );
    expect(result).toContain("map");
    expect(result).toContain("routes");
    expect(result).toContain("fleet");
    expect(result).toContain("finance");
  });

  it("preserves already-unlocked tabs from state", () => {
    // Suppose state has contracts unlocked (e.g. from a save)
    const result = evaluateNavUnlocks(
      makeState({
        unlockedNavTabs: ["map", "routes", "fleet", "finance", "contracts"],
      }),
    );
    expect(result).toContain("contracts");
  });
});

describe("getNewlyUnlockedTabs", () => {
  it("returns tabs present in newTabs but not oldTabs", () => {
    const oldTabs: NavTabId[] = ["map", "routes", "fleet", "finance"];
    const newTabs: NavTabId[] = [
      "map",
      "routes",
      "fleet",
      "finance",
      "research",
    ];
    const result = getNewlyUnlockedTabs(oldTabs, newTabs);
    expect(result).toEqual(["research"]);
  });

  it("returns empty array when nothing new", () => {
    const tabs: NavTabId[] = ["map", "routes", "fleet", "finance"];
    const result = getNewlyUnlockedTabs(tabs, tabs);
    expect(result).toHaveLength(0);
  });

  it("returns multiple newly unlocked tabs", () => {
    const oldTabs: NavTabId[] = ["map", "routes", "fleet", "finance"];
    const newTabs: NavTabId[] = [
      "map",
      "routes",
      "fleet",
      "finance",
      "research",
      "rivals",
      "market",
    ];
    const result = getNewlyUnlockedTabs(oldTabs, newTabs);
    expect(result).toContain("research");
    expect(result).toContain("rivals");
    expect(result).toContain("market");
    expect(result).toHaveLength(3);
  });

  it("does not return tabs that were already in oldTabs", () => {
    const oldTabs: NavTabId[] = ["map", "routes", "fleet", "finance"];
    const newTabs: NavTabId[] = ["map", "routes", "fleet", "finance"];
    const result = getNewlyUnlockedTabs(oldTabs, newTabs);
    expect(result).toHaveLength(0);
  });
});
