import { describe, it, expect } from "vitest";
import type { GameState, ActiveRoute, Contract } from "../../../data/types.ts";
import {
  CargoType,
  ContractType,
  ContractStatus,
  PlanetBiome,
} from "../../../data/types.ts";
import { initAdviserState } from "../../adviser/AdviserEngine.ts";
import { formatContractCapacitySummary } from "../contractModalSummary.ts";

function makeState(activeRoutes: ActiveRoute[]): GameState {
  return {
    seed: 7,
    turn: 3,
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
    galaxy: {
      sectors: [],
      empires: [],
      systems: [
        {
          id: "system-1",
          name: "S1",
          sectorId: "sector-1",
          empireId: "empire-1",
          x: 0,
          y: 0,
          starColor: 0xffffff,
        },
      ],
      planets: [
        {
          id: "planet-1",
          name: "P1",
          systemId: "system-1",
          type: "frontier",
          x: 0,
          y: 0,
          population: 1000,
          biome: PlanetBiome.Colony,
          productionTags: [],
          consumptionTags: [],
          productionScale: 1,
          populationCap: 10,
        },
        {
          id: "planet-2",
          name: "P2",
          systemId: "system-1",
          type: "frontier",
          x: 1,
          y: 0,
          population: 1000,
          biome: PlanetBiome.Colony,
          productionTags: [],
          consumptionTags: [],
          productionScale: 1,
          populationCap: 10,
        },
      ],
    },
    activeRoutes,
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
    routeSlots: 8,
    localRouteSlots: 8,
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
  } as GameState;
}

function makeRoute(id: string, cargoType: CargoType): ActiveRoute {
  return {
    id,
    originPlanetId: "planet-1",
    destinationPlanetId: "planet-2",
    distance: 1,
    cargoType,
  };
}

function makeContract(cargoType: CargoType): Contract {
  return {
    id: "contract-1",
    type: ContractType.TradeAlliance,
    targetEmpireId: null,
    originPlanetId: "planet-1",
    destinationPlanetId: "planet-2",
    cargoType,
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

describe("formatContractCapacitySummary", () => {
  const freightFull = makeState([
    makeRoute("r1", CargoType.Food),
    makeRoute("r2", CargoType.RawMaterials),
    makeRoute("r3", CargoType.Technology),
    makeRoute("r4", CargoType.Luxury),
  ]);

  it("warns of freight overcapacity when the freight pool is full", () => {
    const line = formatContractCapacitySummary(
      makeContract(CargoType.Food),
      freightFull,
    );
    expect(line).toBe(
      "Freight capacity: 4/4 → 5/4 (+1) · route auto-linked — overcapacity penalty applies",
    );
  });

  it("shows spare passenger headroom on the same full-freight state", () => {
    const line = formatContractCapacitySummary(
      makeContract(CargoType.Passengers),
      freightFull,
    );
    expect(line).toBe("Passenger capacity: 0/4 → 1/4 (+1) · route auto-linked");
    expect(line).not.toContain("overcapacity");
  });

  it("counts only the matching pool’s active routes", () => {
    const mixed = makeState([
      makeRoute("r1", CargoType.Food),
      makeRoute("r2", CargoType.Passengers),
    ]);
    expect(
      formatContractCapacitySummary(makeContract(CargoType.Food), mixed),
    ).toContain("Freight capacity: 1/4 → 2/4 (+1)");
    expect(
      formatContractCapacitySummary(makeContract(CargoType.Passengers), mixed),
    ).toContain("Passenger capacity: 1/4 → 2/4 (+1)");
  });

  it("ignores paused routes in both pools and never warns spuriously", () => {
    const withPaused = makeState([
      { ...makeRoute("r1", CargoType.Food), paused: true },
      { ...makeRoute("r2", CargoType.RawMaterials), paused: true },
      { ...makeRoute("r3", CargoType.Technology), paused: true },
      { ...makeRoute("r4", CargoType.Luxury), paused: true },
      makeRoute("r5", CargoType.Food), // the only route drawing capacity
    ]);
    const line = formatContractCapacitySummary(
      makeContract(CargoType.Food),
      withPaused,
    );
    expect(line).toBe("Freight capacity: 1/4 → 2/4 (+1) · route auto-linked");
    expect(line).not.toContain("overcapacity");

    const allPausedPassengers = makeState([
      { ...makeRoute("p1", CargoType.Passengers), paused: true },
    ]);
    expect(
      formatContractCapacitySummary(
        makeContract(CargoType.Passengers),
        allPausedPassengers,
      ),
    ).toBe("Passenger capacity: 0/4 → 1/4 (+1) · route auto-linked");
  });
});
