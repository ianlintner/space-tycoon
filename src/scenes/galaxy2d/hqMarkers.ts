import type { AICompany, GameState, StarSystem } from "../../data/types.ts";

export interface ResolvedHQMarker {
  systemId: string;
  companyId: string;
  name: string;
  isPlayer: boolean;
}

/**
 * Cheap change-key for the resolved HQ marker set. `GalaxyMapScene` compares
 * it against the last-built key so HQ markers refresh when the *inputs* to
 * `resolveHQMarkers` change (companies, homeworlds, first routes) — not only
 * when the galaxy geometry is replaced.
 */
export function buildHQMarkersKey(state: GameState): string {
  return JSON.stringify({
    p: state.homeworldPlanetId ?? null,
    n: state.companyName,
    s: state.galaxy.systems.length,
    pl: state.galaxy.planets.length,
    ai: state.aiCompanies.map((ai) => [
      ai.id,
      ai.name,
      ai.empireId,
      ai.homeworldPlanetId ?? null,
      ai.bankrupt === true,
      ai.activeRoutes[0]?.originPlanetId ?? null,
    ]),
  });
}

function systemForPlanet(
  state: GameState,
  planetId: string | undefined,
): string | null {
  if (!planetId) return null;
  const planet = state.galaxy.planets.find((p) => p.id === planetId);
  if (!planet) return null;
  return state.galaxy.systems.some((s) => s.id === planet.systemId)
    ? planet.systemId
    : null;
}

function sortWithInhabitedFirst(
  state: GameState,
  systems: readonly StarSystem[],
): StarSystem[] {
  const inhabited = new Set(state.galaxy.planets.map((p) => p.systemId));
  return [...systems].sort((a, b) => {
    const ai = inhabited.has(a.id) ? 0 : 1;
    const bi = inhabited.has(b.id) ? 0 : 1;
    if (ai !== bi) return ai - bi;
    return a.id.localeCompare(b.id);
  });
}

function byId(a: StarSystem, b: StarSystem): number {
  return a.id.localeCompare(b.id);
}

/**
 * Deterministically resolve the HQ system for the player and every active
 * rival.
 *
 * Rivals are resolved in two phases so the result never depends on the order
 * of `state.aiCompanies`:
 *   1. Claim each rival's explicit home (homeworld planet, else first active
 *      route's origin planet) first, so a fallback picked for one rival can
 *      never steal a homeworld another rival legitimately owns.
 *   2. For rivals still without a system, walk their empire's systems
 *      (inhabited first, then id) for an unclaimed one, then any unclaimed
 *      system in the galaxy (inhabited first, then id).
 *
 * "Occupied" means "already claimed by another marker", not "inside another
 * rival's empire" — an empire with several systems has room for several HQs,
 * and a rival with no usable home must still get a marker whenever any
 * system is free.
 *
 * Barren-start rivals (no homeworld planet) and replacement rivals (no
 * `homeworldPlanetId` assigned by AISimulator) therefore still get a marker.
 */
export function resolveHQMarkers(state: GameState): ResolvedHQMarker[] {
  const used = new Set<string>();
  const claimed = new Map<string, string>(); // companyId → systemId
  const markers: ResolvedHQMarker[] = [];

  const playerSystem = systemForPlanet(state, state.homeworldPlanetId);
  if (playerSystem) {
    used.add(playerSystem);
    markers.push({
      systemId: playerSystem,
      companyId: "player",
      name: state.companyName,
      isPlayer: true,
    });
  }

  const activeRivals = state.aiCompanies
    .filter((ai) => !ai.bankrupt)
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id));

  // Phase 1 — explicit homes, in stable company-id order.
  for (const ai of activeRivals) {
    const home = systemForPlanet(state, ai.homeworldPlanetId);
    if (home && !used.has(home)) {
      used.add(home);
      claimed.set(ai.id, home);
      continue;
    }
    const routeOrigin = systemForPlanet(
      state,
      ai.activeRoutes[0]?.originPlanetId,
    );
    if (routeOrigin && !used.has(routeOrigin)) {
      used.add(routeOrigin);
      claimed.set(ai.id, routeOrigin);
    }
  }

  // Phase 2 — deterministic fallback for rivals with no usable home.
  const fallbackFor = (ai: AICompany): string | null => {
    const owned = state.galaxy.systems
      .filter((s) => s.empireId === ai.empireId)
      .sort(byId);
    for (const sys of sortWithInhabitedFirst(state, owned)) {
      if (!used.has(sys.id)) return sys.id;
    }
    const anywhere = sortWithInhabitedFirst(state, state.galaxy.systems);
    for (const sys of anywhere) {
      if (!used.has(sys.id)) return sys.id;
    }
    return null;
  };

  for (const ai of activeRivals) {
    let systemId = claimed.get(ai.id) ?? null;
    if (!systemId) {
      systemId = fallbackFor(ai);
      if (systemId) used.add(systemId);
    }
    if (!systemId) continue;
    markers.push({
      systemId,
      companyId: ai.id,
      name: ai.name,
      isPlayer: false,
    });
  }
  return markers;
}
