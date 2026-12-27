import {
  formatRankDelta,
  formatScoreAmount,
  leaderMargin,
} from "../game/scoring/Standings.ts";
import { shortCompanyName } from "./galaxy2d/hqMarkers.ts";
import type { CompanyRanking } from "../game/scoring/ScoreCalculator.ts";

/**
 * Pure formatting and placement for the Turn Report Race Standings card.
 *
 * Kept outside `TurnReportScene.ts` (which imports Phaser) so the tie, leader
 * and fit rules can be unit tested without a browser canvas.
 *
 * The `#1` decision is driven by the row's ranked position (`rank === 1`), not
 * by its index in the list: competition ranking gives every tied leader the
 * same rank `1`, and each of those rows must read "tied lead" (or the shared
 * margin) rather than falling into the "−N to #1" branch with a zero gap.
 */
export function formatStandingsRowGap(
  rank: number,
  leadOverSecond: number,
  leaderScore: number,
  rowScore: number = leaderScore,
): string {
  if (rank === 1) {
    return leadOverSecond > 0
      ? `+${formatScoreAmount(leadOverSecond)} lead`
      : "tied lead";
  }
  return `−${formatScoreAmount(Math.max(0, leaderScore - rowScore))} to #1`;
}

export interface StandingsLine {
  companyId: string;
  isPlayer: boolean;
  text: string;
}

/**
 * One line per company, in rank order. The margin comes from the rankings
 * themselves: `getStandings().leadOverSecond` is the PLAYER's lead and is 0
 * whenever a rival is ahead, which made a clear rival leader read as a tie.
 */
export function buildStandingsLines(
  rankings: readonly CompanyRanking[],
  playerPrevRank: number | undefined,
): StandingsLine[] {
  const lead = leaderMargin(rankings);
  const leaderScore = rankings[0]?.score ?? 0;
  return rankings.map((r) => {
    const gap = formatStandingsRowGap(r.rank, lead, leaderScore, r.score);
    const delta = r.isPlayer ? formatRankDelta(playerPrevRank, r.rank) : "";
    const mark = r.isPlayer ? "★" : "◆";
    return {
      companyId: r.companyId,
      isPlayer: r.isPlayer,
      text: `${mark} #${r.rank} ${shortCompanyName(r.name)}  ${gap}${delta ? ` ${delta}` : ""}`,
    };
  });
}

/** Wide enough for the longest short name, its gap and a rank change. */
const CARD_W = 340;
export const STANDINGS_HEADER_H = 24;
export const STANDINGS_ROW_H = 17;
const CARD_PAD_BOTTOM = 6;

export interface StandingsCardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Lower-right slot for the card inside the Financials panel, above the
 * Continue button and below `contentBottom` (the last financial line that
 * would sit behind it). Returns null when it does not fit; the caller then
 * hides the card, because the Rivals tab carries the same standings.
 */
export function placeStandingsCard(opts: {
  rowCount: number;
  panelX: number;
  panelY: number;
  panelW: number;
  panelH: number;
  continueTop: number;
  contentBottom: number;
}): StandingsCardRect | null {
  const height =
    STANDINGS_HEADER_H + opts.rowCount * STANDINGS_ROW_H + CARD_PAD_BOTTOM;
  const width = CARD_W;
  const bottom = Math.min(opts.panelY + opts.panelH - 10, opts.continueTop - 8);
  const y = bottom - height;
  if (y < opts.contentBottom || width + 24 > opts.panelW) return null;
  return { x: opts.panelX + opts.panelW - width - 12, y, width, height };
}
