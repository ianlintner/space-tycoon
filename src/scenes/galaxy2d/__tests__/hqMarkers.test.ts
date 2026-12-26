import { describe, it, expect } from "vitest";
import type { GameState } from "../../../data/types.ts";
import { AIPersonality } from "../../../data/types.ts";
import { resolveHQMarkers } from "../hqMarkers.ts";

function makeAI(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `Rival ${id}`,
    empireId: `empire-${id}`,
    cash: 1000,
    activeRoutes: [],
    reputation: 0,
    totalCargoDelivered: 0,
    personality: AIPersonality.SteadyHauler,
    bankrupt: false,
    ceoName: "CEO",
    ceoPortrait: { portraitId: "ceo-01", category: "human" },
    ...overrides,
  };
}

function stateWith(
  aiCompanies: unknown[],
  overrides: Record<string, unknown> = {},
) {
  return {
    companyName: "Player Corp",
    homeworldPlanetId: "p-home",
    aiCompanies,
    galaxy: {
      systems: [
        { id: "s-home", empireId: "empire-1" },
        { id: "s-a", empireId: "empire-a" },
        { id: "s-b", empireId: "empire-b" },
        { id: "s-free", empireId: "" },
      ],
      planets: [
        { id: "p-home", systemId: "s-home" },
        { id: "p-a", systemId: "s-a" },
        { id: "p-b", systemId: "s-b" },
      ],
    },
    ...overrides,
  } as unknown as GameState;
}

describe("resolveHQMarkers", () => {
  it("uses homeworld planets when present and skips bankrupt rivals", () => {
    const markers = resolveHQMarkers(
      stateWith([
        makeAI("a", { homeworldPlanetId: "p-a" }),
        makeAI("b", { homeworldPlanetId: "p-b", bankrupt: true }),
      ]),
    );
    expect(markers).toEqual([
      {
        systemId: "s-home",
        companyId: "player",
        name: "Player Corp",
        isPlayer: true,
      },
      { systemId: "s-a", companyId: "a", name: "Rival a", isPlayer: false },
    ]);
  });

  it("falls back to the first active route's origin planet", () => {
    const markers = resolveHQMarkers(
      stateWith([
        makeAI("a", {
          homeworldPlanetId: undefined,
          activeRoutes: [{ originPlanetId: "p-b" }],
        }),
      ]),
    );
    expect(markers.find((m) => m.companyId === "a")?.systemId).toBe("s-b");
  });

  it("gives barren-start and replacement rivals a deterministic fallback HQ", () => {
    const rivals = [
      makeAI("a", { empireId: "empire-a" }),
      makeAI("b", { empireId: "empire-b" }),
    ];
    const first = resolveHQMarkers(stateWith(rivals));
    const second = resolveHQMarkers(stateWith([...rivals].reverse()));
    expect(first.filter((m) => !m.isPlayer)).toHaveLength(2);
    expect(new Set(first.map((m) => m.systemId)).size).toBe(3);
    expect(
      first
        .filter((m) => !m.isPlayer)
        .map((m) => m.systemId)
        .sort(),
    ).toEqual(
      second
        .filter((m) => !m.isPlayer)
        .map((m) => m.systemId)
        .sort(),
    );
  });
});
