/**
 * Pure copy/gating helpers for the short-game (Sprint) scenario, shared by the
 * turn report and the Game Over screen so their wording cannot drift apart.
 *
 * The Q5 halftime banner is keyed on `maxTurns <= 10` (the same run-length
 * predicate the accelerated nav unlocks use): any 10-quarter run gets the
 * milestone. The Game Over flourish stays keyed on the chosen Sprint preset
 * with its stock 10-turn length, so a shortened or extended run never claims
 * a Sprint finale it did not play.
 */
import {
  GAME_LENGTH_PRESETS,
  isShortGame,
  isSprintPreset,
} from "../../data/constants.ts";
import type { GameOutcome } from "./ScoreCalculator.ts";

export interface SprintRunState {
  gameSize: GameState["gameSize"];
  turn: number;
  maxTurns: number;
  gameOverReason: string | null;
}

// Import type only to avoid a runtime cycle with constants.ts.
import type { GameState } from "../../data/types.ts";

/** Q5 is the halfway point of a 10-quarter run. */
export const SPRINT_HALFTIME_TURN = 5;

/**
 * True for a live short run (<= 10 quarters) whose just-finished turn was Q5.
 * A run that already ended (including bankruptcy on Q5) must not show a
 * "5 quarters left" call to action.
 */
export function shouldShowHalftimeBanner(
  state: SprintRunState,
  lastTurnTurn: number,
): boolean {
  return (
    isShortGame(state.maxTurns) &&
    state.maxTurns >= SPRINT_HALFTIME_TURN &&
    state.gameOverReason == null &&
    lastTurnTurn === SPRINT_HALFTIME_TURN &&
    state.turn <= state.maxTurns
  );
}

/** Rank/gap/quarters-remaining call to action shown in the Q5 banner. */
export function formatHalftimeBannerText(
  rank: number,
  of: number,
  gapToLeader: number,
  maxTurns: number = GAME_LENGTH_PRESETS.sprint.maxTurns,
): string {
  const gap =
    gapToLeader > 0
      ? `Gap to #1: \u00A7${Math.round(gapToLeader).toLocaleString("en-US")}. `
      : "You are tied for #1. ";
  const remaining = Math.max(0, maxTurns - SPRINT_HALFTIME_TURN);
  return (
    `HALFTIME CHECK (Q${SPRINT_HALFTIME_TURN}/${maxTurns}) — ` +
    `You are #${rank}/${of}. ${gap}` +
    `${remaining} quarters left to take #1.`
  );
}

export interface GameOverCopyState {
  companyName: string;
  gameSize: GameState["gameSize"];
  turn: number;
  maxTurns: number;
  gameOverReason: string | null;
  outcome: GameOutcome;
}

/**
 * Sprint end-of-run subtitle. The "Sprint won" flourish is reserved for a
 * genuine Q10 victory; a bankruptcy or an early/shortened finish gets plain,
 * accurate copy that reports the actual rank and turn reached.
 */
export function formatGameOverSubtitle(state: GameOverCopyState): string {
  const { companyName, outcome, gameOverReason, turn } = state;
  const sprint = isSprintPreset(state.gameSize);
  const completedCampaign =
    sprint &&
    state.maxTurns === GAME_LENGTH_PRESETS.sprint.maxTurns &&
    gameOverReason !== "bankruptcy" &&
    turn >= state.maxTurns;
  // One shared terminator: a completed Sprint names Q10, every other run
  // just closes the rank sentence. Keeping the period here avoids fragile
  // punctuation stitching in the branches below.
  const suffix = completedCampaign ? ` at Q${state.maxTurns}.` : ".";
  const closing = completedCampaign
    ? "The Sprint is over; take another run at #1."
    : "The top spot is still within reach.";

  if (outcome.kind === "bankruptcy" || gameOverReason === "bankruptcy") {
    return `${companyName} has gone bankrupt after ${Math.max(0, turn - 1)} turns.`;
  }
  if (outcome.kind === "victory") {
    const base = `Congratulations, ${companyName}! You finished #1 of ${outcome.of} companies${suffix}`;
    return completedCampaign
      ? `${base} Sprint won — you took the top spot at the final quarter.`
      : base;
  }
  return `${companyName}, you finished #${outcome.rank} of ${outcome.of} companies${suffix} ${closing}`;
}
