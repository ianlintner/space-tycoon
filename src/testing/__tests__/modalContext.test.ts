import { describe, it, expect } from "vitest";
import { assertModalContext, hasModalTargeting } from "../modalContext.ts";
import type { ModalLayerInfo } from "../types.ts";

function layer(
  targetScene?: string,
  key: string | null = "communication",
): ModalLayerInfo {
  return { scene: "GameHUDScene", key, texts: ["Rex: hello"], targetScene };
}

describe("assertModalContext", () => {
  it("accepts a tutorial modal whose target scene is active", () => {
    expect(() =>
      assertModalContext(
        [layer("RoutesScene")],
        ["GameHUDScene", "RoutesScene"],
        "RoutesScene",
      ),
    ).not.toThrow();
  });

  it("fails when a tutorial modal targets a scene that is not active", () => {
    expect(() =>
      assertModalContext(
        [layer("RoutesScene")],
        ["GameHUDScene", "TurnReportScene"],
      ),
    ).toThrow(/targets RoutesScene/);
  });

  it("fails when the expected tutorial modal is absent, so the check cannot silently no-op", () => {
    expect(() =>
      assertModalContext(
        [layer("GameHUDScene")],
        ["GameHUDScene"],
        "RoutesScene",
      ),
    ).toThrow(/expected modal targeting RoutesScene/);
  });

  it("fails when two modal layers are open at once", () => {
    expect(() =>
      assertModalContext([layer(), layer()], ["GameHUDScene"]),
    ).toThrow(/at most 1 modal layer/);
  });
});

describe("hasModalTargeting", () => {
  it("is false while the asynchronous tutorial dialogue has not opened", () => {
    expect(hasModalTargeting([], "RoutesScene")).toBe(false);
    expect(hasModalTargeting([layer("GameHUDScene")], "RoutesScene")).toBe(
      false,
    );
  });

  it("is true once a modal with the expected target scene is open", () => {
    expect(
      hasModalTargeting(
        [layer("GameHUDScene"), layer("RoutesScene")],
        "RoutesScene",
      ),
    ).toBe(true);
  });
});
