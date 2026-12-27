import { CargoType, ContractStatus } from "../../data/types.ts";
import type {
  GameState,
  CargoType as CargoTypeT,
  AICompany,
  TechState,
} from "../../data/types.ts";
import {
  BASE_FREIGHT_CAPACITY,
  BASE_PASSENGER_CAPACITY,
  CARGO_DIVERSITY_BONUS,
} from "../../data/constants.ts";
import {
  getTotalFreightCapacity,
  getTotalPassengerCapacity,
} from "../tech/TechEffects.ts";

// ---------------------------------------------------------------------------
// High score types
// ---------------------------------------------------------------------------

export interface HighScore {
  name: string;
  score: number;
  seed: number;
  date: string;
}

const HIGH_SCORES_KEY = "sft_high_scores";
const MAX_HIGH_SCORES = 10;

// ---------------------------------------------------------------------------
// Score calculation
// ---------------------------------------------------------------------------

/**
 * Calculate the final score for a game state.
 *
 * Formula:
 *   netWorth (cash + ship values - loan balances)
 *   + reputation * 100
 *   + totalCargoDelivered * 0.5
 *   + routeCount * 500
 *   + empiresTraded * 1000
 *   + distinctCargoTypesDelivered * CARGO_DIVERSITY_BONUS
 */
export function calculateScore(state: GameState): number {
  // Net worth: cash - loan balances (capacity pools have no liquidation value).
  const loanBalance = state.loans.reduce(
    (sum, loan) => sum + loan.remainingBalance,
    0,
  );
  const netWorth = state.cash - loanBalance;

  // Reputation bonus
  const reputationBonus = state.reputation * 100;

  // Total cargo delivered across all turns + count distinct cargo types
  const allCargoTypes: CargoTypeT[] = Object.values(CargoType);
  let totalCargoDelivered = 0;
  const cargoTypeTotals = new Map<CargoTypeT, number>();
  for (const turnResult of state.history) {
    for (const ct of allCargoTypes) {
      const amount = turnResult.cargoDelivered[ct] ?? 0;
      totalCargoDelivered += amount;
      if (amount > 0) {
        cargoTypeTotals.set(ct, (cargoTypeTotals.get(ct) ?? 0) + amount);
      }
    }
  }
  const cargoBonus = totalCargoDelivered * 0.5;

  // Cargo diversity bonus: reward trading many different cargo types
  const distinctCargoTypes = cargoTypeTotals.size;
  const diversityBonus = distinctCargoTypes * CARGO_DIVERSITY_BONUS;

  // Route count bonus
  const routeBonus = state.activeRoutes.length * 500;

  // Empire trading bonus: count distinct empires the player has routes into
  const empiresTraded = countEmpiresTraded(state);
  const empireBonus = empiresTraded * 1000;

  // Phase 3: Empires unlocked bonus
  const empiresUnlocked = state.unlockedEmpireIds.length;
  const empireUnlockBonus = empiresUnlocked * 1500;

  // Phase 3: Contracts completed bonus
  const contractsCompleted = state.contracts.filter(
    (c) => c.status === ContractStatus.Completed,
  ).length;
  const contractBonus = contractsCompleted * 750;

  // Phase 3: Techs researched bonus
  const techsResearched = state.tech.completedTechIds.length;
  const techBonus = techsResearched * 500;

  // Phase 5: Hub station bonus
  const hubRoomCount = state.stationHub?.rooms.length ?? 0;
  const hubLevel = state.stationHub?.level ?? 0;
  const hubBonus = hubRoomCount * 300 + hubLevel * 500;

  const score =
    netWorth +
    reputationBonus +
    cargoBonus +
    routeBonus +
    empireBonus +
    diversityBonus +
    empireUnlockBonus +
    contractBonus +
    techBonus +
    hubBonus;
  return Math.round(score);
}

/**
 * Count distinct empires the player has active routes going to/from.
 */
function countEmpiresTraded(state: GameState): number {
  const empireIds = new Set<string>();
  for (const route of state.activeRoutes) {
    // Find system for origin and destination planets
    for (const sys of state.galaxy.systems) {
      const originMatch = route.originPlanetId.startsWith(
        `planet-${sys.id.replace("system-", "")}-`,
      );
      const destMatch = route.destinationPlanetId.startsWith(
        `planet-${sys.id.replace("system-", "")}-`,
      );
      if (originMatch) empireIds.add(sys.empireId);
      if (destMatch) empireIds.add(sys.empireId);
    }
  }
  return empireIds.size;
}

/**
 * Compute the net worth of an AI company for ranking.
 */
function computeAINetWorth(company: AICompany): number {
  return company.cash;
}

export interface CompanyRanking {
  /** Stable identity for UI matching ("player" or an AI company id). */
  companyId: string;
  /** Competition rank: tied scores share the same rank. */
  rank: number;
  name: string;
  isPlayer: boolean;
  netWorth: number;
  /** Total freight + passenger capacity (the current fleet model). */
  fleetSize: number;
  routeCount: number;
  score: number;
}

/** Fleet capacity for a company whose tech state is unavailable (v6 saves). */
const DEFAULT_FLEET_CAPACITY = BASE_FREIGHT_CAPACITY + BASE_PASSENGER_CAPACITY;

function fleetCapacity(tech: TechState | undefined): number {
  if (!tech) return DEFAULT_FLEET_CAPACITY;
  return getTotalFreightCapacity(tech) + getTotalPassengerCapacity(tech);
}

/**
 * Rank the player against all AI companies.
 * Returns array sorted by score descending (ties broken by name for a stable
 * display order), with a competition rank that makes equal scores share a place.
 */
export function rankCompanies(state: GameState): CompanyRanking[] {
  const playerScore = calculateScore(state);
  const playerNetWorth =
    state.cash - state.loans.reduce((sum, l) => sum + l.remainingBalance, 0);

  const rankings: CompanyRanking[] = [
    {
      rank: 1,
      companyId: "player",
      name: state.companyName,
      isPlayer: true,
      netWorth: Math.round(playerNetWorth),
      fleetSize: fleetCapacity(state.tech),
      routeCount: state.activeRoutes.length,
      score: playerScore,
    },
  ];

  for (const ai of state.aiCompanies) {
    const aiNetWorth = computeAINetWorth(ai);
    const aiScore = Math.round(
      aiNetWorth +
        ai.reputation * 100 +
        ai.totalCargoDelivered * 0.5 +
        ai.activeRoutes.length * 500,
    );
    rankings.push({
      rank: 1,
      companyId: ai.id,
      name: ai.name,
      isPlayer: false,
      netWorth: Math.round(aiNetWorth),
      fleetSize: fleetCapacity(ai.techState),
      routeCount: ai.activeRoutes.length,
      score: aiScore,
    });
  }

  rankings.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  for (const entry of rankings) {
    entry.rank =
      1 + rankings.filter((other) => other.score > entry.score).length;
  }
  return rankings;
}

export type GameOutcomeKind = "victory" | "placed" | "bankruptcy";

export interface GameOutcome {
  rank: number;
  of: number;
  isWin: boolean;
  kind: GameOutcomeKind;
  /** Headline text rendered by GameOverScene. */
  label: string;
}

/**
 * Single source of truth for the end-of-game outcome. Victory means finishing
 * #1 by score; every other non-bankrupt result is a placement, not a loss.
 */
export function getGameOutcome(state: GameState): GameOutcome {
  const rankings = rankCompanies(state);
  const of = rankings.length;
  const rank = rankings.find((r) => r.isPlayer)?.rank ?? of;

  if (state.gameOverReason === "bankruptcy") {
    return {
      rank,
      of,
      isWin: false,
      kind: "bankruptcy",
      label: "BANKRUPTCY!",
    };
  }
  if (rank === 1) {
    return { rank, of, isWin: true, kind: "victory", label: "VICTORY!" };
  }
  return {
    rank,
    of,
    isWin: false,
    kind: "placed",
    label: `FINISHED #${rank} OF ${of}`,
  };
}

// ---------------------------------------------------------------------------
// High score persistence (localStorage)
// ---------------------------------------------------------------------------

/**
 * Retrieve the current high scores from localStorage.
 */
export function getHighScores(): HighScore[] {
  try {
    const raw = localStorage.getItem(HIGH_SCORES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as HighScore[];
  } catch {
    return [];
  }
}

/**
 * Save a new high score to localStorage. Keeps only the top 10 scores.
 */
export function saveHighScore(name: string, score: number, seed: number): void {
  const existing = getHighScores();

  const entry: HighScore = {
    name,
    score,
    seed,
    date: new Date().toISOString(),
  };

  const updated = [...existing, entry]
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_HIGH_SCORES);

  localStorage.setItem(HIGH_SCORES_KEY, JSON.stringify(updated));
}
