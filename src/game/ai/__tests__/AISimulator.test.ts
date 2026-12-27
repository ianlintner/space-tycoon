/**
 * AISimulator tests for the Sprint preset: accelerated rival replacement and
 * valid homeworlds on replacement companies.
 */
import { describe, it, expect } from "vitest";
import { replaceBankruptCompanies } from "../AISimulator.ts";
import { SeededRNG } from "../../../utils/SeededRNG.ts";
import { initAdviserState } from "../../adviser/AdviserEngine.ts";
import {
  CargoType,
  EMPTY_DIPLOMACY_STATE,
  PlanetBiome,
} from "../../../data/types.ts";
import type {
  AICompany,
  GameState,
  Planet,
  StarSystem,
} from "../../../data/types.ts";

function makeState(overrides: Partial<GameState> = {}): GameState {
  const empires = [
    {
      id: "emp-1",
      name: "Alpha",
      color: 0xffffff,
      tariffRate: 0,
      disposition: "neutral",
      homeSystemId: "sys-1",
      leaderName: "Leader",
      leaderPortrait: { portraitId: "p1", category: "human" },
      archetype: "trade",
      ownedSpecials: [],
    },
  ] as unknown as GameState["galaxy"]["empires"];
  const systems: StarSystem[] = [
    {
      id: "sys-1",
      name: "Alpha",
      sectorId: "sec-1",
      empireId: "emp-1",
      x: 0,
      y: 0,
      starColor: 0xffcc00,
    },
    {
      id: "sys-2",
      name: "Beta",
      sectorId: "sec-1",
      empireId: "emp-1",
      x: 10,
      y: 0,
      starColor: 0xffcc00,
    },
  ];
  const planets: Planet[] = [
    {
      id: "planet-a",
      name: "Alpha I",
      systemId: "sys-1",
      type: "frontier",
      x: 0,
      y: 0,
      population: 100,
      biome: PlanetBiome.Colony,
      productionTags: [CargoType.RawMaterials],
      consumptionTags: [],
      productionScale: 1,
      populationCap: 200,
    },
    {
      id: "planet-b",
      name: "Beta I",
      systemId: "sys-2",
      type: "frontier",
      x: 10,
      y: 0,
      population: 0, // uninhabited — must not be chosen as a homeworld
      biome: PlanetBiome.AsteroidBelt,
      productionTags: [],
      consumptionTags: [],
      productionScale: 1,
      populationCap: 100,
    },
  ];
  return {
    seed: 42,
    turn: 3,
    maxTurns: 10,
    phase: "planning",
    cash: 280000,
    loans: [],
    reputation: 50,
    companyName: "Test Corp",
    ceoName: "Test CEO",
    ceoPortrait: { portraitId: "p1", category: "human" },
    gameSize: "sprint",
    galaxyShape: "spiral",
    playerEmpireId: "emp-1",
    galaxy: {
      sectors: [{ id: "sec-1", name: "Core", x: 0, y: 0, color: 0xffffff }],
      empires,
      systems,
      planets,
    },
    activeRoutes: [],
    market: {
      fuelPrice: 12,
      fuelTrend: "stable",
      planetMarkets: {},
    },
    aiCompanies: [],
    activeEvents: [],
    history: [],
    storyteller: {
      playerHealthScore: 50,
      headwindBias: 0,
      turnsInDebt: 0,
      consecutiveProfitTurns: 0,
      turnsSinceLastDecision: 0,
      turnsSinceLastDilemma: 999,
      recentIntensity: 0,
      mode: "steady",
    },
    score: 0,
    gameOver: false,
    gameOverReason: null,
    adviser: initAdviserState(),
    routeSlots: 4,
    localRouteSlots: 2,
    galacticRouteSlots: 2,
    unlockedEmpireIds: ["emp-1"],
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
    unlockedNavTabs: [],
    reputationTier: "unknown",
    hyperlanes: [],
    borderPorts: [],
    diplomaticRelations: [],
    diplomacy: EMPTY_DIPLOMACY_STATE,
    pendingRivalMessages: [],
    ...overrides,
  };
}

function makeBankruptCompany(): AICompany {
  return {
    id: "ai-0",
    name: "Defunct Corp",
    empireId: "emp-1",
    cash: 0,
    activeRoutes: [],
    reputation: 10,
    totalCargoDelivered: 0,
    personality: "steadyHauler",
    bankrupt: true,
    bankruptTurn: 1,
    generation: 1,
    ceoName: "Former CEO",
    ceoPortrait: { portraitId: "p1", category: "human" },
  };
}

describe("replaceBankruptCompanies — Sprint preset", () => {
  it("replaces after 2 turns of bankruptcy in Sprint (not the standard 3)", () => {
    const state = makeState({ gameSize: "sprint", turn: 3 });
    const result = replaceBankruptCompanies(
      [makeBankruptCompany()],
      state,
      new SeededRNG(42),
    );
    // bankruptTurn=1, turn=3 → 2 turns elapsed → replaced at Sprint delay 2
    expect(result[0].bankrupt).toBe(false);
    expect(result[0].name).not.toBe("Defunct Corp");
    expect(result[0].generation).toBe(2);
  });

  it("keeps a banker bankrupt for one turn in Sprint", () => {
    const state = makeState({ gameSize: "sprint", turn: 2 });
    const result = replaceBankruptCompanies(
      [makeBankruptCompany()],
      state,
      new SeededRNG(42),
    );
    expect(result[0].bankrupt).toBe(true);
  });

  it("uses the standard 3-turn delay for non-Sprint presets, even with a shortened maxTurns", () => {
    const state = makeState({ gameSize: "standard", turn: 3, maxTurns: 45 });
    const result = replaceBankruptCompanies(
      [makeBankruptCompany()],
      state,
      new SeededRNG(42),
    );
    // 2 turns elapsed < 3 → still bankrupt
    expect(result[0].bankrupt).toBe(true);

    const shortened = makeState({
      gameSize: "standard",
      turn: 3,
      maxTurns: 10,
    });
    expect(
      replaceBankruptCompanies(
        [makeBankruptCompany()],
        shortened,
        new SeededRNG(42),
      )[0].bankrupt,
    ).toBe(true);
  });

  it("gives replacement companies a valid inhabited homeworld", () => {
    const state = makeState({ gameSize: "sprint", turn: 3 });
    const result = replaceBankruptCompanies(
      [makeBankruptCompany()],
      state,
      new SeededRNG(42),
    );
    expect(result[0].homeworldPlanetId).toBe("planet-a");
    const planet = state.galaxy.planets.find(
      (p) => p.id === result[0].homeworldPlanetId,
    );
    expect(planet).toBeDefined();
    expect(planet?.population).toBeGreaterThan(0);
  });

  it("does not spawn replacements in the final 20% of a Sprint game", () => {
    const state = makeState({ gameSize: "sprint", turn: 9 });
    const company = { ...makeBankruptCompany(), bankruptTurn: 5 };
    const result = replaceBankruptCompanies(
      [company],
      state,
      new SeededRNG(42),
    );
    expect(result[0].bankrupt).toBe(true);
  });

  it("falls back to the legacy delay for missing/unknown/inherited gameSize", () => {
    for (const bad of [undefined, "", "future-preset", "constructor"]) {
      const state = makeState({
        gameSize: bad as unknown as GameState["gameSize"],
        turn: 3,
      });
      // 2 turns elapsed: unknown presets must not crash and must use the
      // legacy 3-turn delay (still bankrupt at turn 3).
      const result = replaceBankruptCompanies(
        [makeBankruptCompany()],
        state,
        new SeededRNG(42),
      );
      expect(result[0].bankrupt, `gameSize=${String(bad)}`).toBe(true);
    }
  });
});
