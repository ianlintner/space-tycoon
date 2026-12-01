import { describe, expect, it } from "vitest";
import { wrapPlayerEmpireName } from "../playerEmpireLabel.ts";

describe("wrapPlayerEmpireName", () => {
  it("keeps a name that already fits on one line", () => {
    expect(
      wrapPlayerEmpireName("Stars Republic", 120, (s) => s.length * 7),
    ).toBe("Stars Republic");
  });

  it("uses measured pixels, not a fixed character count", () => {
    // Narrow glyphs fit more per line than wide glyphs at the same width.
    const measured = wrapPlayerEmpireName(
      "iiiiiiiiiiiiiiiiiiiiiiiiii",
      60,
      (s) => s.length * 3,
    );
    expect(measured.split("\n")[0].length).toBe(20);

    const wide = wrapPlayerEmpireName(
      "WWWWWWWWWWWWWWWWWWWWWWWWWW",
      60,
      (s) => s.length * 10,
    );
    expect(wide.split("\n")[0].length).toBe(6);
  });

  it("wraps instead of truncating a long multi-word name", () => {
    const joined = wrapPlayerEmpireName(
      "The United Drift Confederacy of Outer Systems",
      100,
      (s) => s.length * 7,
    );
    expect(joined.replace(/\n/g, " ")).toBe(
      "The United Drift Confederacy of Outer Systems",
    );
    expect(joined).toContain("\n");
  });

  it("breaks a single over-wide word at measured boundaries", () => {
    const joined = wrapPlayerEmpireName(
      "Supercalifragilisticexpialidocious",
      50,
      (s) => s.length * 7,
    );
    expect(joined.replace(/\n/g, "")).toBe(
      "Supercalifragilisticexpialidocious",
    );
    expect(joined).toContain("\n");
  });

  it("falls back to a dash for an unknown empire", () => {
    expect(wrapPlayerEmpireName("", 100, (s) => s.length * 7)).toBe("—");
  });
});
