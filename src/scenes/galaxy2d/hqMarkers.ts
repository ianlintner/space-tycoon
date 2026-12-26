import type { AICompany, GameState } from "../../data/types.ts";

export interface ResolvedHQMarker {
  systemId: string;
  companyId: string;
  name: string;
  isPlayer: boolean;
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

/** Is this system already claimed as another company's HQ? */
function isOccupied(
  state: GameState,
  systemId: string,
  used: Set<string>,
  ignoreEmpireId?: string,
): boolean {
  if (used.has(systemId)) return true;
  const system = state.galaxy.systems.find((s) => s.id === systemId);
  if (!system) return true;
  const ownerEmpire = system.empireId;
  if (!ownerEmpire) return false;
  if (ignoreEmpireId && ownerEmpire === ignoreEmpireId) return false;
  // An empire-less/other company's homeworld is occupied; empty neutral
  // systems are the fallback pool.
  return state.aiCompanies.some(
    (ai) => !ai.bankrupt && ai.empireId === ownerEmpire,
  );
}

function fallbackSystem(state: GameState, ai: AICompany, used: Set<string>) {
  const owned = state.galaxy.systems
    .filter((s) => s.empireId === ai.empireId)
    .sort((a, b) => a.id.localeCompare(b.id));
  const inhabited = owned.filter((s) =>
    state.galaxy.planets.some((p) => p.systemId === s.id),
  );
  for (const sys of [...inhabited, ...owned]) {
    if (!used.has(sys.id)) return sys.id;
  }
  const unoccupied = state.galaxy.systems
    .filter((s) => !isOccupied(state, s.id, used))
    .sort((a, b) => a.id.localeCompare(b.id));
  return unoccupied[0]?.id ?? null;
}

/**
 * Deterministically resolve the HQ system for the player and every active
 * rival. Barren-start and replacement rivals without a homeworld planet or
 * a valid first route are still given a marker.
 */
export function resolveHQMarkers(state: GameState): ResolvedHQMarker[] {
  const used = new Set<string>();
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

  for (const ai of state.aiCompanies) {
    if (ai.bankrupt) continue;
    let systemId = systemForPlanet(state, ai.homeworldPlanetId);
    if (!systemId || isOccupied(state, systemId, used, ai.empireId)) {
      systemId = systemForPlanet(state, ai.activeRoutes[0]?.originPlanetId);
    }
    if (!systemId || isOccupied(state, systemId, used, ai.empireId)) {
      systemId = fallbackSystem(state, ai, used);
    }
    if (!systemId) continue;
    used.add(systemId);
    markers.push({
      systemId,
      companyId: ai.id,
      name: ai.name,
      isPlayer: false,
    });
  }
  return markers;
}
