import { describe, it, expect } from "vitest";
import { formatStandingsRowGap } from "../turnReportStandingsRow.ts";

describe("formatStandingsRowGap", () => {
  it("shows the leader's margin for an outright #1 (player or rival)", () => {
    expect(formatStandingsRowGap(1, 300, 1200)).toBe("+300 lead");
    // Rival leads by 300 over the player.
    expect(formatStandingsRowGap(1, 300, 1300)).toBe("+300 lead");
  });

  it("shows 'tied lead' for every row tied at #1 (not just the first row)", () => {
    // Two companies share the top score: both rows carry rank 1.
    expect(formatStandingsRowGap(1, 0, 1000)).toBe("tied lead");
    expect(formatStandingsRowGap(1, 0, 1000)).toBe("tied lead");
  });

  it("shows the gap to #1 for every row ranked below #1", () => {
    expect(formatStandingsRowGap(2, 0, 1000, 900)).toBe("−100 to #1");
    expect(formatStandingsRowGap(3, 0, 1000, 250)).toBe("−750 to #1");
    // A negative gap is clamped so a tied-but-ranked-lower row never prints "−-5".
    expect(formatStandingsRowGap(4, 0, 1000, 1010)).toBe("−0 to #1");
  });
});
