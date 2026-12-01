import { describe, expect, it } from "vitest";
import {
  empireInitials,
  fitEmpireName,
  interEmpireLabel,
} from "../empireLabels.ts";

describe("empireLabels", () => {
  it("builds initialisms that skip filler words", () => {
    expect(empireInitials("The Outer Compact")).toBe("OC");
    expect(empireInitials("United Reach Imperium")).toBe("URI");
    expect(
      empireInitials("The United Drift Confederacy of Outer Systems"),
    ).toBe("UDCOS");
  });

  it("falls back to three letters for a one-word name", () => {
    expect(empireInitials("Kraxis")).toBe("KRA");
  });

  it("keeps the full name when it fits, never a hard slice", () => {
    expect(fitEmpireName("The Outer Compact", () => true)).toBe(
      "The Outer Compact",
    );
    expect(fitEmpireName("The Outer Compact", () => false)).toBe("OC");
  });

  it("labels inter-empire routes with both initialisms", () => {
    expect(interEmpireLabel("The Outer Compact", "United Reach Imperium")).toBe(
      "OC\u2192URI",
    );
  });
});
