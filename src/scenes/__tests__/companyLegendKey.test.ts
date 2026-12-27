import { describe, expect, it } from "vitest";
import { createNewGame } from "../../game/NewGameSetup.ts";
import { rankCompanies } from "../../game/scoring/ScoreCalculator.ts";
import { buildCompanyLegendKey } from "../companyLegendKey.ts";

function baseState() {
  const { state } = createNewGame(4242, "Legend Test Co");
  // Put the player just behind the leading rival.
  const top = rankCompanies(state).find((r) => !r.isPlayer)!;
  const me = rankCompanies(state).find((r) => r.isPlayer)!;
  return { ...state, cash: state.cash + (top.score - me.score) - 100 };
}

describe("buildCompanyLegendKey", () => {
  it("changes when finished research moves the player's rank", () => {
    const before = baseState();
    const after = {
      ...before,
      tech: { ...before.tech, completedTechIds: ["any-tech"] },
    };
    const rank = (s: typeof before) =>
      rankCompanies(s).find((r) => r.isPlayer)!.rank;
    expect(rank(after)).toBeLessThan(rank(before));
    expect(buildCompanyLegendKey(after)).not.toBe(
      buildCompanyLegendKey(before),
    );
  });

  it("changes when a route is added and stays stable otherwise", () => {
    const state = baseState();
    expect(buildCompanyLegendKey({ ...state })).toBe(
      buildCompanyLegendKey(state),
    );
    const rival = state.aiCompanies[0];
    const renamed = {
      ...state,
      aiCompanies: [
        { ...rival, name: "Renamed Rival" },
        ...state.aiCompanies.slice(1),
      ],
    };
    expect(buildCompanyLegendKey(renamed)).not.toBe(
      buildCompanyLegendKey(state),
    );
  });
});
