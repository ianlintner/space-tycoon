import { PlanetType } from "./types.ts";

/**
 * Player-facing names for planet types. The raw `PlanetType` values are
 * machine identifiers (`techWorld`, `luxuryWorld`, ...) and must never be
 * rendered directly in the UI.
 */
export const PLANET_TYPE_NAMES: Record<PlanetType, string> = {
  [PlanetType.Agricultural]: "Agricultural",
  [PlanetType.Mining]: "Mining",
  [PlanetType.TechWorld]: "Tech World",
  [PlanetType.Manufacturing]: "Manufacturing",
  [PlanetType.LuxuryWorld]: "Luxury World",
  [PlanetType.CoreWorld]: "Core World",
  [PlanetType.Frontier]: "Frontier",
};

/** Human-readable label for a planet type, with a safe fallback. */
export function planetTypeName(type: PlanetType): string {
  return PLANET_TYPE_NAMES[type] ?? "Unknown Type";
}
