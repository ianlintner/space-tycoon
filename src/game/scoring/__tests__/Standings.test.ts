import { describe, it, expect } from "vitest";
import {
  formatRankDelta,
  formatStandingsChip,
  getStandings,
  getStandingsUnlockTurn,
  leaderMargin,
} from "../Standings.ts";
import type { CompanyRanking } from "../ScoreCalculator.ts";
import type { GameState } from "../../../data/types.ts";
import { AIPersonality } from "../../../data/types.ts";
import { initAdviserState } from "../../adviser/AdviserEngine.ts";

function ranking(overrides: Partial<CompanyRanking>): CompanyRanking {
  return {
    companyId: "x",
    rank: 1,
    name: "X",
    isPlayer: false,
    netWorth: 0,
    fleetSize: 8,
    routeCount: 0,
    score: 0,
    ...overrides,
  };
}

function makeAI(id: string, name: string, cash: number) {
  return {
    id,
    name,
    empireId: `empire-${id}`,
    cash,
    activeRoutes: [],
    reputation: 0,
    totalCargoDelivered: 0,
    personality: AIPersonality.SteadyHauler,
    bankrupt: false,
    ceoName: "CEO",
    ceoPortrait: { portraitId: "ceo-01", category: "human" },
  };
}

function makeState(cash: number, aiCash: number): GameState {
  return {
    seed: 42,
    turn: 10,
    maxTurns: 20,
    phase: "planning",
    cash,
    loans: [],
    reputation: 0,
    companyName: "Player Corp",
    ceoName: "Commander",
    ceoPortrait: { portraitId: "ceo-01", category: "human" },
    gameSize: "quick",
    galaxyShape: "spiral",
    playerEmpireId: "empire-1",
    galaxy: { sectors: [], empires: [], systems: [], planets: [] },
    activeRoutes: [],
    market: { fuelPrice: 12, fuelTrend: "stable", planetMarkets: {} },
    aiCompanies: [makeAI("1", "Rival One", aiCash)],
    activeEvents: [],
    history: [],
    storyteller: {
      playerHealthScore: 50,
      headwindBias: 0,
      turnsInDebt: 0,
      consecutiveProfitTurns: 0,
      turnsSinceLastDecision: 0,
    },
    score: 0,
    gameOver: false,
    adviser: initAdviserState(),
    routeSlots: 4,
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
  } as unknown as GameState;
}

const base = { of: 5, gapToLeader: 0, leadOverSecond: 0 };

describe("formatStandingsChip", () => {
  it("shows the gap to #1 when trailing", () => {
    expect(formatStandingsChip({ ...base, rank: 3, gapToLeader: 1234 })).toBe(
      "Rank #3/5 · −§1,234 to #1",
    );
    expect(formatStandingsChip({ ...base, rank: 2, gapToLeader: 45_000 })).toBe(
      "Rank #2/5 · −§45K to #1",
    );
    expect(
      formatStandingsChip({ ...base, rank: 5, gapToLeader: 2_500_000 }),
    ).toBe("Rank #5/5 · −§2.5M to #1");
  });
  it("shows the lead when ranked first", () => {
    expect(formatStandingsChip({ ...base, rank: 1, leadOverSecond: 800 })).toBe(
      "Rank #1/5 · +§800 lead",
    );
    expect(formatStandingsChip({ ...base, rank: 1 })).toBe(
      "Rank #1/5 · leading",
    );
  });
  it("has a compact form", () => {
    expect(formatStandingsChip({ ...base, rank: 4 }, true)).toBe("#4/5");
  });
});

describe("getStandingsUnlockTurn", () => {
  it("returns 3 for a 10-quarter or shorter run (Sprint)", () => {
    expect(getStandingsUnlockTurn({ maxTurns: 10 })).toBe(3);
    expect(getStandingsUnlockTurn({ maxTurns: 8 })).toBe(3);
  });

  it("returns 5 for longer runs, even for the Sprint preset", () => {
    expect(getStandingsUnlockTurn({ maxTurns: 25 })).toBe(5);
    expect(getStandingsUnlockTurn({ maxTurns: 45 })).toBe(5);
    expect(getStandingsUnlockTurn({ maxTurns: 80 })).toBe(5);
    expect(getStandingsUnlockTurn({ maxTurns: 11 })).toBe(5);
  });
});

describe("formatRankDelta", () => {
  it("formats movement", () => {
    expect(formatRankDelta(4, 2)).toBe("▲2");
    expect(formatRankDelta(1, 2)).toBe("▼1");
    expect(formatRankDelta(3, 3)).toBe("=");
    expect(formatRankDelta(undefined, 3)).toBe("");
  });
});

describe("leaderMargin", () => {
  it("returns the gap from #1 to the best other score, regardless of who leads", () => {
    expect(
      leaderMargin([
        ranking({ score: 1200, rank: 1, companyId: "ai-1" }),
        ranking({ score: 900, rank: 2, companyId: "player" }),
      ]),
    ).toBe(300);
  });
  it("returns 0 for a tie at #1 and for a single company", () => {
    expect(
      leaderMargin([
        ranking({ score: 1000, rank: 1 }),
        ranking({ score: 1000, rank: 1 }),
      ]),
    ).toBe(0);
    // A third company far behind does not turn the tie into a lead.
    expect(
      leaderMargin([
        ranking({ score: 1000, rank: 1 }),
        ranking({ score: 1000, rank: 1 }),
        ranking({ score: 400, rank: 3 }),
      ]),
    ).toBe(0);
    expect(leaderMargin([ranking({ score: 1000 })])).toBe(0);
    expect(leaderMargin([])).toBe(0);
  });
});

describe("getStandings", () => {
  it("reports the leader's true margin when a rival leads", () => {
    // Player 1000 cash vs rival 1300 cash → rival is #1 by 300.
    const snap = getStandings(makeState(1000, 1300));
    expect(snap.rank).toBe(2);
    expect(snap.leaderIsPlayer).toBe(false);
    expect(snap.gapToLeader).toBe(300);
  });
  it("reports the player's lead over the best rival when the player leads", () => {
    const snap = getStandings(makeState(2000, 1000));
    expect(snap.rank).toBe(1);
    expect(snap.leadOverSecond).toBe(1000);
  });
  it("reports a zero lead on a #1 tie", () => {
    const snap = getStandings(makeState(1000, 1000));
    expect(snap.rank).toBe(1);
    expect(snap.leadOverSecond).toBe(0);
  });
});
