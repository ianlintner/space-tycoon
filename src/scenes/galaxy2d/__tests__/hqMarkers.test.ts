import { describe, it, expect } from "vitest";
import type { GameState } from "../../../data/types.ts";
import { AIPersonality } from "../../../data/types.ts";
import { resolveHQMarkers, shortCompanyName } from "../hqMarkers.ts";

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

  it("accepts a rival's first-route origin even inside another rival's empire", () => {
    // Rival "a" has no homeworld; its first route starts in s-b, which is
    // empire-b's system. Rival "b" owns empire-b but has no homeworld. The
    // origin must still be honored once "a" claims it; "b" then falls back
    // to its own next free system rather than dropping off the map.
    const state = stateWith(
      [
        makeAI("a", {
          empireId: "empire-a",
          activeRoutes: [{ originPlanetId: "p-b" }],
        }),
        makeAI("b", { empireId: "empire-b" }),
      ],
      {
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
      },
    );
    const markers = resolveHQMarkers(state);
    expect(markers.find((m) => m.companyId === "a")?.systemId).toBe("s-b");
    // Rival b still gets a marker on its own free system (s-b is taken by a).
    expect(markers.find((m) => m.companyId === "b")).toBeDefined();
    expect(new Set(markers.map((m) => m.systemId)).size).toBe(markers.length);
  });

  it("reserves every rival's valid homeworld before assigning fallbacks", () => {
    // Rival "a" has no homeworld and empire-a. Rival "b" owns s-b as its
    // homeworld. If fallbacks were assigned first, "a" could take s-b; with
    // reservation, "b" keeps it.
    const rivals = [
      makeAI("a", { empireId: "empire-a" }),
      makeAI("b", { empireId: "empire-b", homeworldPlanetId: "p-b" }),
    ];
    const markers = resolveHQMarkers(stateWith(rivals));
    expect(markers.find((m) => m.companyId === "b")?.systemId).toBe("s-b");
    expect(markers.find((m) => m.companyId === "a")).toBeDefined();
    expect(new Set(markers.map((m) => m.systemId)).size).toBe(3);
  });

  it("never lets a first-route origin take another rival's homeworld", () => {
    // "a" has no homeworld and trades out of p-b, which is "b"'s homeworld.
    // The homeworld is the stronger claim even though "a" sorts first.
    const rivals = [
      makeAI("a", {
        empireId: "empire-a",
        activeRoutes: [{ originPlanetId: "p-b" }],
      }),
      makeAI("b", { empireId: "empire-b", homeworldPlanetId: "p-b" }),
    ];
    for (const order of [rivals, [...rivals].reverse()]) {
      const markers = resolveHQMarkers(stateWith(order));
      expect(markers.find((m) => m.companyId === "b")?.systemId).toBe("s-b");
      expect(markers.find((m) => m.companyId === "a")?.systemId).toBe("s-a");
    }
  });

  it("never drops a rival while a free system exists (both input orders)", () => {
    const rivals = [
      makeAI("a", { empireId: "empire-a", homeworldPlanetId: "p-a" }),
      makeAI("b", { empireId: "empire-b" }),
      makeAI("c", { empireId: "empire-c" }),
    ];
    const first = resolveHQMarkers(stateWith(rivals));
    const second = resolveHQMarkers(stateWith([...rivals].reverse()));
    expect(first.filter((m) => !m.isPlayer)).toHaveLength(3);
    expect(second.filter((m) => !m.isPlayer)).toHaveLength(3);
    expect(new Set(first.map((m) => m.systemId)).size).toBe(4);
    // Order of state.aiCompanies must not change placements.
    const byId = (ms: typeof first) =>
      ms
        .filter((m) => !m.isPlayer)
        .map((m) => `${m.companyId}@${m.systemId}`)
        .sort();
    expect(byId(first)).toEqual(byId(second));
  });

  it("gives every rival a distinct marker even when their empires are empty", () => {
    // Barren-start rivals whose empire has no systems at all still get markers
    // from the global free pool.
    const state = stateWith(
      [
        makeAI("a", { empireId: "empire-missing-a" }),
        makeAI("b", { empireId: "empire-missing-b" }),
      ],
      {
        galaxy: {
          systems: [
            { id: "s-home", empireId: "empire-1" },
            { id: "s-x", empireId: "empire-other" },
            { id: "s-y", empireId: "empire-other" },
          ],
          planets: [{ id: "p-home", systemId: "s-home" }],
        },
      },
    );
    const markers = resolveHQMarkers(state);
    expect(markers.filter((m) => !m.isPlayer)).toHaveLength(2);
    expect(new Set(markers.map((m) => m.systemId)).size).toBe(3);
  });
});

describe("shortCompanyName", () => {
  it("keeps names that fit and drops whole words from longer ones", () => {
    expect(shortCompanyName("Solaris-Lumen")).toBe("Solaris-Lumen");
    expect(shortCompanyName("Drakon Worldwide")).toBe("Drakon Worldwide");
    expect(shortCompanyName("Stellar Shipping Co.")).toBe("Stellar Shipping");
    expect(shortCompanyName("Lumen Heavy Industries")).toBe("Lumen Heavy");
    expect(shortCompanyName("Tessera Prime & Atlas")).toBe("Tessera Prime");
  });

  it("caps a single very long word", () => {
    expect(shortCompanyName("Intergalacticmegafreight")).toHaveLength(20);
  });
});
