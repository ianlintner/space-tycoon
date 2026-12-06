import { describe, it, expect } from "vitest";
import {
  buildRivalAdviserMessage,
  shouldDeferRivalMessage,
} from "../RivalMessageDialogue.ts";

describe("shouldDeferRivalMessage", () => {
  it("defers informational messages after a dilemma", () => {
    expect(shouldDeferRivalMessage(true, undefined)).toBe(true);
  });
  it("keeps informational messages blocking when no dilemma fired", () => {
    expect(shouldDeferRivalMessage(false, undefined)).toBe(false);
  });
  it("never defers proposals (they carry a decision)", () => {
    expect(shouldDeferRivalMessage(true, ["Accept", "Decline"])).toBe(false);
  });
});

describe("buildRivalAdviserMessage", () => {
  it("builds a non-blocking commentary message", () => {
    const m = buildRivalAdviserMessage(
      "r1",
      "taunt",
      "Kael",
      "Pareto",
      "Hi.",
      5,
    );
    expect(m.context).toBe("commentary");
    expect(m.turnGenerated).toBe(5);
    expect(m.text).toContain("Kael (Pareto): Hi.");
  });
});
