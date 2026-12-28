import { CargoType } from "../../data/types.ts";
import type { Contract, GameState } from "../../data/types.ts";
import {
  getTotalFreightCapacity,
  getTotalPassengerCapacity,
} from "../tech/TechEffects.ts";
import { getCapacityCostForScope } from "../fleet/CapacityManager.ts";
import { getRouteScope } from "../routes/RouteManager.ts";

/**
 * Truthful, pool-specific capacity impact of accepting a contract.
 *
 * A contract's cargo type decides which global fleet pool it draws from:
 * passengers use the passenger pool, everything else uses freight. The new
 * contract's route is auto-linked on accept, so its scope cost is charged to
 * the same pool as the routes already active in it.
 */
export function formatContractCapacitySummary(
  contract: Contract,
  state: GameState,
): string {
  const passengers = contract.cargoType === CargoType.Passengers;
  const poolLabel = passengers ? "Passenger" : "Freight";
  const total = passengers
    ? getTotalPassengerCapacity(state.tech)
    : getTotalFreightCapacity(state.tech);

  const used = state.activeRoutes
    .filter(
      (route) =>
        // Paused routes consume no pool capacity anywhere else (FleetScene,
        // AdviserEngine, TurnSimulator), so they must not inflate the modal's
        // "current usage" or trigger a false overcapacity warning here.
        !route.paused &&
        (passengers
          ? route.cargoType === CargoType.Passengers
          : route.cargoType !== CargoType.Passengers),
    )
    .reduce(
      (sum, route) =>
        sum +
        getCapacityCostForScope(
          getRouteScope(
            {
              originPlanetId: route.originPlanetId,
              destinationPlanetId: route.destinationPlanetId,
            },
            state,
          ),
        ),
      0,
    );

  const cost = getCapacityCostForScope(
    getRouteScope(
      {
        originPlanetId: contract.originPlanetId,
        destinationPlanetId: contract.destinationPlanetId,
      },
      state,
    ),
  );
  const projected = used + cost;
  const penalty = projected > total ? " — overcapacity penalty applies" : "";

  return `${poolLabel} capacity: ${used}/${total} → ${projected}/${total} (+${cost}) · route auto-linked${penalty}`;
}
