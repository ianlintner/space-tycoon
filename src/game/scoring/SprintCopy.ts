/**
 * Pure copy/gating helpers for the Sprint scenario, shared by the turn report
 * and the Game Over screen so their wording cannot drift apart.
 *
 * Every Sprint decision is keyed on the chosen preset (`gameSize`), never on a
 * mutable `maxTurns` override — sandbox configs and the QA `setMaxTurns` hook
 * shorten non-Sprint runs and must not inherit Sprint behaviour.
 */
import { GAME_LENGTH_PRESETS, isSprintPreset } from "../../data/constants.ts";
import type { GameOutcome } from "./ScoreCalculator.ts";

export interface SprintRunState {
  gameSize: GameState["gameSize"];
  turn: number;
  maxTurns: number;
  gameOverReason: string | null;
}

// Import type only to avoid a runtime cycle with constants.ts.
import type { GameState } from "../../data/types.ts";

/** Q5 is the halfway point of the 10-quarter Sprint. */
export const SPRINT_HALFTIME_TURN = 5;

/**
 * True only for a live Sprint run whose just-finished turn was Q5. A run that
 * already ended (including bankruptcy on Q5) must not show a "5 quarters
 * left" call to action.
 */
export function shouldShowHalftimeBanner(
  state: SprintRunState,
  lastTurnTurn: number,
): boolean {
  return (
    isSprintPreset(state.gameSize) &&
    state.maxTurns === GAME_LENGTH_PRESETS.sprint.maxTurns &&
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
): string {
  const gap =
    gapToLeader > 0
      ? `Gap to #1: \u00A7${Math.round(gapToLeader).toLocaleString("en-US")}. `
      : "You are tied for #1. ";
  const remaining = GAME_LENGTH_PRESETS.sprint.maxTurns - SPRINT_HALFTIME_TURN;
  return (
    `HALFTIME CHECK (Q5/10) — You are #${rank}/${of}. ${gap}` +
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
