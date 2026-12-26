/**
 * Pure formatting for the gap column of the Turn Report Race Standings card.
 *
 * Kept outside `TurnReportScene.ts` (which imports Phaser) so the tie / leader
 * rules can be unit tested without a browser canvas.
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
    return leadOverSecond > 0 ? `+${leadOverSecond} lead` : "tied lead";
  }
  return `−${Math.max(0, leaderScore - rowScore)} to #1`;
}
