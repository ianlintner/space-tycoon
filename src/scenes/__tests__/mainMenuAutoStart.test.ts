import { describe, it, expect } from "vitest";
import { shouldAutoStart } from "../MainMenuScene.ts";

/**
 * The direct-start latch rules. `?play=1` / embedded launches skip the menu
 * only on the initial boot and only when there is no save to continue; every
 * later return to the menu (Game Over → Main Menu, Sandbox → Back to Menu)
 * shows the real menu. A pending Play click is honoured only by the menu that
 * received it.
 */
describe("shouldAutoStart (MainMenuScene direct-start predicate)", () => {
  it("boot with ?play=1/embed and no save starts setup", () => {
    expect(
      shouldAutoStart({
        boot: true,
        requested: false,
        directLaunch: true,
        hasSave: false,
      }),
    ).toBe(true);
  });

  it("boot of a direct visitor (no ?play=1, no pending click) shows the menu", () => {
    expect(
      shouldAutoStart({
        boot: true,
        requested: false,
        directLaunch: false,
        hasSave: false,
      }),
    ).toBe(false);
  });

  it("a pending Play click received during boot starts setup", () => {
    expect(
      shouldAutoStart({
        boot: true,
        requested: true,
        directLaunch: false,
        hasSave: false,
      }),
    ).toBe(true);
  });

  it("a save always keeps the menu — a direct launch must never shadow Continue", () => {
    expect(
      shouldAutoStart({
        boot: true,
        requested: true,
        directLaunch: true,
        hasSave: true,
      }),
    ).toBe(false);
    expect(
      shouldAutoStart({
        boot: true,
        requested: false,
        directLaunch: true,
        hasSave: true,
      }),
    ).toBe(false);
  });

  it("a later return to the menu never auto-starts, even for a ?play=1 launch", () => {
    expect(
      shouldAutoStart({
        boot: false,
        requested: false,
        directLaunch: true,
        hasSave: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoStart({
        boot: false,
        requested: true,
        directLaunch: true,
        hasSave: false,
      }),
    ).toBe(false);
  });
});
