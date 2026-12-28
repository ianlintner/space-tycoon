import { describe, it, expect } from "vitest";
import {
  guidePromptGeometry,
  isLiveHudLabel,
  shouldShowActionPrompt,
} from "../hudActionPrompt.ts";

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

describe("guidePromptGeometry", () => {
  it("anchors the guide CTA and dismiss inside the right-edge chip", () => {
    const g = guidePromptGeometry(20, 900, 100, true);
    expect(g.promptRight).toBe(912);
    expect(g.promptY).toBe(160);
    expect(g.ctaX).toBeLessThan(g.promptRight);
    expect(g.dismissX).toBeLessThan(g.ctaX);
    expect(g.labelX).toBeLessThan(g.dismissX);
    expect(g.labelWidth).toBeGreaterThan(120);
    // The label is right-origin: it extends leftward from labelX, so its
    // left edge must clear the content area and its right edge sits before
    // the dismiss control.
    expect(g.labelX).toBeLessThan(g.dismissX);
    expect(g.labelX - g.labelWidth).toBeGreaterThanOrEqual(20 + 8);
  });

  it("follows a viewport resize instead of retaining the old right edge", () => {
    const before = guidePromptGeometry(20, 900, 100, true);
    const after = guidePromptGeometry(10, 600, 80, true);
    expect(after.promptRight).toBeLessThan(before.promptRight);
    expect(after.ctaX).toBeLessThan(before.ctaX);
    expect(after.dismissX).toBeLessThan(before.dismissX);
    expect(after.labelX).toBeLessThan(before.labelX);
    expect(after.promptY).toBeLessThan(before.promptY);
  });

  it("falls back to the plain chip geometry when the guide is hidden", () => {
    const g = guidePromptGeometry(20, 900, 100, false);
    expect(g.labelX).toBe(g.promptRight - 10);
    expect(g.labelWidth).toBe(340);
  });
});
