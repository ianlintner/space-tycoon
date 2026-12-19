import { describe, it, expect } from "vitest";
import { isLiveHudLabel, shouldShowActionPrompt } from "../hudActionPrompt.ts";

const NON_MAP_SCENES = [
  "RoutesScene",
  "TurnReportScene",
  "SimPlaybackScene",
  "TechTreeScene",
  "ContractsScene",
  "FinanceScene",
  "FleetScene",
  "MarketScene",
  "DiplomacyScene",
  "EmpireScene",
  "CompetitionScene",
  "StationBuilderScene",
];

describe("HUD floating action prompt scope", () => {
  it("shows only on the map during planning", () => {
    expect(shouldShowActionPrompt("GalaxyMapScene", "planning")).toBe(true);
  });

  it("hides on the map outside planning", () => {
    expect(shouldShowActionPrompt("GalaxyMapScene", "simulation")).toBe(false);
    expect(shouldShowActionPrompt("GalaxyMapScene", "review")).toBe(false);
  });

  it.each(NON_MAP_SCENES)("hides on %s (planning)", (scene) => {
    expect(shouldShowActionPrompt(scene, "planning")).toBe(false);
  });

  it("hides on every non-map scene in every phase", () => {
    for (const scene of NON_MAP_SCENES) {
      for (const phase of ["planning", "simulation", "review"] as const) {
        expect(shouldShowActionPrompt(scene, phase)).toBe(false);
      }
    }
  });
});

describe("HUD shared helper liveness", () => {
  const hud = { key: "GameHUDScene" };

  it("accepts a label owned by the live HUD scene", () => {
    expect(isLiveHudLabel({ scene: hud, isDestroyed: false }, hud)).toBe(true);
  });

  it("rejects a label whose scene was stopped and destroyed", () => {
    expect(isLiveHudLabel({ scene: undefined, isDestroyed: true }, hud)).toBe(
      false,
    );
    expect(isLiveHudLabel({ scene: hud, isDestroyed: true }, hud)).toBe(false);
  });

  it("rejects missing labels and labels from another scene", () => {
    expect(isLiveHudLabel(undefined, hud)).toBe(false);
    expect(isLiveHudLabel({ scene: { key: "Other" } }, hud)).toBe(false);
  });
});
