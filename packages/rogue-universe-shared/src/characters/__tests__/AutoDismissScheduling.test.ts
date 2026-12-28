import { describe, it, expect } from "vitest";
import {
  shouldArmAutoDismiss,
  shouldFinishTypewriterImmediately,
  type AutoDismissSchedulingInput,
} from "../AutoDismissScheduling.ts";

function input(overrides: Partial<AutoDismissSchedulingInput> = {}) {
  return {
    drawerOpen: true,
    typingInProgress: true,
    charIndex: 0,
    textLength: 250,
    ...overrides,
  };
}

describe("AdviserPanel auto-dismiss scheduling", () => {
  it("defers the countdown while a visible message is still typing", () => {
    expect(shouldArmAutoDismiss(input())).toBe(false);
    expect(shouldArmAutoDismiss(input({ charIndex: 249 }))).toBe(false);
  });

  it("resets the previous countdown when a new message starts typing", () => {
    // displayCurrent() cancels the old countdown, then the deferral rule
    // keeps the drawer open until the new message finishes typing.
    expect(shouldArmAutoDismiss(input({ charIndex: 250 }))).toBe(true);
    expect(shouldArmAutoDismiss(input())).toBe(false);
    expect(shouldArmAutoDismiss(input({ charIndex: 250 }))).toBe(true);
  });

  it("arms the countdown on the last character of the typewriter", () => {
    expect(shouldArmAutoDismiss(input({ charIndex: 250 }))).toBe(true);
  });

  it("arms the countdown when a message is skipped or already complete", () => {
    expect(
      shouldArmAutoDismiss(input({ typingInProgress: false, charIndex: 12 })),
    ).toBe(true);
    expect(
      shouldArmAutoDismiss(input({ typingInProgress: false, charIndex: 250 })),
    ).toBe(true);
  });

  it("arms the countdown for appended messages while the drawer is open", () => {
    // The appendMessages path does not call displayCurrent(); the visible
    // message may already be typed, in which case no last-character callback
    // will ever fire and the countdown must be armed here.
    expect(
      shouldArmAutoDismiss(input({ typingInProgress: false, charIndex: 42 })),
    ).toBe(true);
  });

  it("never arms a countdown while the drawer is closed", () => {
    expect(shouldArmAutoDismiss(input({ drawerOpen: false }))).toBe(false);
    expect(
      shouldArmAutoDismiss(
        input({ drawerOpen: false, typingInProgress: false, charIndex: 250 }),
      ),
    ).toBe(false);
  });

  it("treats empty messages as immediately finished so a timer is armed", () => {
    expect(shouldFinishTypewriterImmediately(0)).toBe(true);
    expect(shouldFinishTypewriterImmediately(1)).toBe(false);
    expect(
      shouldArmAutoDismiss(
        input({ charIndex: 0, textLength: 0, typingInProgress: false }),
      ),
    ).toBe(true);
  });
});
