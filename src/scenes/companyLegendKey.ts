import type { GameState } from "../data/types.ts";
import { rankCompanies } from "../game/scoring/ScoreCalculator.ts";

/**
 * Change key for the galaxy map's company legend and filter. It is built from
 * the ranked rows the legend prints, so anything that moves a rank (contracts,
 * research, hub rooms, loans, reputation, cargo) refreshes it, not only the
 * inputs someone remembered to list. `unlockedEmpireIds` covers the
 * open/locked state of the empire rows in the same panel.
 */
export function buildCompanyLegendKey(state: GameState): string {
  return JSON.stringify([
    rankCompanies(state).map((r) => [
      r.companyId,
      r.name,
      r.rank,
      r.routeCount,
    ]),
    state.unlockedEmpireIds,
  ]);
}
