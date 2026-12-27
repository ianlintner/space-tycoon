import { describe, it, expect } from "vitest";
import type { CompanyRanking } from "../../game/scoring/ScoreCalculator.ts";
import {
  buildStandingsLines,
  formatStandingsRowGap,
  placeStandingsCard,
} from "../turnReportStandingsRow.ts";

function row(
  companyId: string,
  name: string,
  rank: number,
  score: number,
): CompanyRanking {
  return {
    companyId,
    name,
    rank,
    score,
    isPlayer: companyId === "player",
    netWorth: score,
    fleetSize: 0,
    routeCount: 0,
  };
}

describe("buildStandingsLines", () => {
  it("shows a leading rival's real margin, not a tie", () => {
    const lines = buildStandingsLines(
      [
        row("ai-0", "Solaris Solutions", 1, 128_000),
        row("ai-1", "Drakon Worldwide", 2, 127_700),
        row("player", "Deep Space Transport", 3, 90_000),
      ],
      1,
    );
    expect(lines.map((l) => l.text)).toEqual([
      "◆ #1 Solaris  +§300 lead",
      "◆ #2 Drakon Worldwide  −§300 to #1",
      "★ #3 Deep Space  −§38K to #1 ▼2",
    ]);
  });

  it("shows the player's lead when the player is first", () => {
    const lines = buildStandingsLines(
      [row("player", "Me", 1, 5_000), row("ai-0", "Rival", 2, 4_000)],
      undefined,
    );
    expect(lines[0].text).toBe("★ #1 Me  +§1,000 lead");
    expect(lines[1].text).toBe("◆ #2 Rival  −§1,000 to #1");
  });

  it("marks every company tied at #1, even with a third far behind", () => {
    const lines = buildStandingsLines(
      [
        row("ai-0", "Rival", 1, 5_000),
        row("player", "Me", 1, 5_000),
        row("ai-1", "Last", 3, 1_000),
      ],
      1,
    );
    expect(lines[0].text).toBe("◆ #1 Rival  tied lead");
    expect(lines[1].text).toBe("★ #1 Me  tied lead =");
    expect(lines[2].text).toBe("◆ #3 Last  −§4,000 to #1");
  });
});

describe("formatStandingsRowGap", () => {
  it("shows the leader's margin for an outright #1 (player or rival)", () => {
    expect(formatStandingsRowGap(1, 300, 1200)).toBe("+§300 lead");
    // Rival leads by 300 over the player.
    expect(formatStandingsRowGap(1, 300, 1300)).toBe("+§300 lead");
  });

  it("shows 'tied lead' for every row tied at #1 (not just the first row)", () => {
    // Two companies share the top score: both rows carry rank 1.
    expect(formatStandingsRowGap(1, 0, 1000)).toBe("tied lead");
    expect(formatStandingsRowGap(1, 0, 1000, 1000)).toBe("tied lead");
  });

  it("shows the gap to #1 for every row ranked below #1", () => {
    expect(formatStandingsRowGap(2, 0, 1000, 900)).toBe("−§100 to #1");
    expect(formatStandingsRowGap(3, 0, 1000, 250)).toBe("−§750 to #1");
    // A negative gap is clamped so a tied-but-ranked-lower row never prints "−-5".
    expect(formatStandingsRowGap(4, 0, 1000, 1010)).toBe("−§0 to #1");
  });

  it("shortens large amounts the same way the HUD rank chip does", () => {
    expect(formatStandingsRowGap(1, 1_250_000, 2_000_000)).toBe("+§1.3M lead");
    expect(formatStandingsRowGap(2, 0, 700_000, 139_000)).toBe("−§561K to #1");
  });
});

describe("placeStandingsCard", () => {
  const wide = {
    rowCount: 4,
    panelX: 250,
    panelY: 80,
    panelW: 900,
    panelH: 580,
    continueTop: 620,
    contentBottom: 260,
  };

  it("sits in the lower right, above Continue and inside the panel", () => {
    const slot = placeStandingsCard(wide)!;
    expect(slot).not.toBeNull();
    expect(slot.y + slot.height).toBeLessThanOrEqual(wide.continueTop);
    expect(slot.x).toBeGreaterThan(wide.panelX + wide.panelW / 2);
    expect(slot.x + slot.width).toBeLessThanOrEqual(wide.panelX + wide.panelW);
  });

  it("follows the panel when the window shrinks", () => {
    const slot = placeStandingsCard({
      ...wide,
      panelW: 560,
      panelH: 420,
      continueTop: 455,
    })!;
    expect(slot.x + slot.width).toBeLessThanOrEqual(wide.panelX + 560);
    expect(slot.y + slot.height).toBeLessThanOrEqual(455);
  });

  it("hides rather than covering the last financial line", () => {
    expect(
      placeStandingsCard({ ...wide, panelH: 260, continueTop: 300 }),
    ).toBeNull();
  });

  it("hides when the panel is narrower than the card", () => {
    expect(placeStandingsCard({ ...wide, panelW: 260 })).toBeNull();
  });

  it("keeps five or more companies visible when there is room", () => {
    expect(placeStandingsCard({ ...wide, rowCount: 9 })).not.toBeNull();
  });
});
