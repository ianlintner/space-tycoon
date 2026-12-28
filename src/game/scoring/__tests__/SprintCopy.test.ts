import { describe, it, expect } from "vitest";
import {
  formatGameOverSubtitle,
  formatHalftimeBannerText,
  formatHalftimeBannerTextForStandings,
  shouldShowHalftimeBanner,
  type GameOverCopyState,
  type HalftimeStandings,
  type SprintRunState,
} from "../SprintCopy.ts";
import type { GameOutcome } from "../ScoreCalculator.ts";

const sprintRun: SprintRunState = {
  gameSize: "sprint",
  turn: 5,
  maxTurns: 10,
  gameOverReason: null,
};

const outcome = (kind: GameOutcome["kind"], rank: number): GameOutcome => ({
  rank,
  of: 4,
  isWin: kind === "victory",
  kind,
  label: kind === "victory" ? "VICTORY!" : `FINISHED #${rank} OF 4`,
});

const gameOver = (
  overrides: Partial<GameOverCopyState> = {},
): GameOverCopyState => ({
  companyName: "Test Co",
  gameSize: "sprint",
  turn: 11,
  maxTurns: 10,
  gameOverReason: null,
  outcome: outcome("victory", 1),
  ...overrides,
});

describe("shouldShowHalftimeBanner", () => {
  it("shows at Q5 for a live sprint run", () => {
    expect(shouldShowHalftimeBanner(sprintRun, 5)).toBe(true);
  });

  it("does not show at any other quarter", () => {
    expect(shouldShowHalftimeBanner(sprintRun, 4)).toBe(false);
    expect(shouldShowHalftimeBanner(sprintRun, 6)).toBe(false);
  });

  it("shows for any live run of 10 quarters or fewer (maxTurns <= 10)", () => {
    expect(
      shouldShowHalftimeBanner(
        { ...sprintRun, gameSize: "standard", maxTurns: 10 },
        5,
      ),
    ).toBe(true);
    expect(
      shouldShowHalftimeBanner(
        { ...sprintRun, gameSize: "quick", maxTurns: 8 },
        5,
      ),
    ).toBe(true);
  });

  it("does not show for a run shorter than the Q5 milestone", () => {
    expect(
      shouldShowHalftimeBanner({ ...sprintRun, maxTurns: 4, turn: 5 }, 5),
    ).toBe(false);
  });

  it("does not show for a Sprint whose maxTurns was extended past 10", () => {
    expect(
      shouldShowHalftimeBanner({ ...sprintRun, maxTurns: 12, turn: 5 }, 5),
    ).toBe(false);
  });

  it("does not show once the run has ended (including bankruptcy on Q5)", () => {
    expect(
      shouldShowHalftimeBanner(
        { ...sprintRun, gameOverReason: "bankruptcy" },
        5,
      ),
    ).toBe(false);
    expect(shouldShowHalftimeBanner({ ...sprintRun, turn: 11 }, 5)).toBe(false);
  });
});

describe("formatHalftimeBannerText", () => {
  it("names the rank, gap and remaining quarters", () => {
    expect(formatHalftimeBannerText(3, 4, 700259.4)).toBe(
      "HALFTIME CHECK (Q5/10) — You are #3/4. Gap to #1: §700,259. 5 quarters left to take #1.",
    );
    expect(formatHalftimeBannerText(3, 4, 100, 8)).toBe(
      "HALFTIME CHECK (Q5/8) — You are #3/4. Gap to #1: §100. 3 quarters left to take #1.",
    );
  });

  it("handles a tie for first", () => {
    expect(formatHalftimeBannerText(1, 4, 0)).toBe(
      "HALFTIME CHECK (Q5/10) — You are #1/4. You are tied for #1. 5 quarters left to take #1.",
    );
  });

  it("tells a sole leader they lead instead of calling them tied", () => {
    // getStandings reports leadOverSecond for the player at #1; with a
    // positive margin the banner must not claim a tie or "take #1".
    expect(formatHalftimeBannerText(1, 4, 0, 10, 50000)).toBe(
      "HALFTIME CHECK (Q5/10) — You are #1/4. You lead #2 by §50,000. 5 quarters left to stay #1.",
    );
  });

  it("does not call a leader tied when the margin is zero", () => {
    // leadOverSecond === 0 at #1 means a genuine tie; the tie wording stays.
    const text = formatHalftimeBannerText(1, 4, 0, 10, 0);
    expect(text).toContain("tied for #1");
    expect(text).not.toContain("lead #2");
  });
});

describe("formatHalftimeBannerTextForStandings (report wiring)", () => {
  // Shaped exactly like the StandingsSnapshot fields getStandings() returns,
  // so the Turn Report's sole-leader / tied / chasing branches are locked
  // end-to-end at the copy boundary (not just the positional helper).
  const snap = (over: Partial<HalftimeStandings>): HalftimeStandings => ({
    rank: 1,
    of: 4,
    gapToLeader: 0,
    leadOverSecond: 0,
    ...over,
  });

  it("writes the leader line for a sole #1 leader's snapshot", () => {
    const text = formatHalftimeBannerTextForStandings(
      snap({ rank: 1, gapToLeader: 0, leadOverSecond: 50000 }),
      10,
    );
    expect(text).toBe(
      "HALFTIME CHECK (Q5/10) — You are #1/4. You lead #2 by §50,000. 5 quarters left to stay #1.",
    );
    expect(text).toContain("stay #1");
    expect(text).not.toContain("tied for #1");
  });

  it("writes the tie line for a #1 snapshot with zero margin", () => {
    const text = formatHalftimeBannerTextForStandings(
      snap({ rank: 1, gapToLeader: 0, leadOverSecond: 0 }),
      10,
    );
    expect(text).toContain("You are tied for #1.");
    expect(text).toContain("5 quarters left to take #1.");
    expect(text).not.toContain("lead #2");
  });

  it("writes the gap line for a chasing snapshot", () => {
    const text = formatHalftimeBannerTextForStandings(
      snap({ rank: 3, gapToLeader: 700259.4, leadOverSecond: 0 }),
      10,
    );
    expect(text).toBe(
      "HALFTIME CHECK (Q5/10) — You are #3/4. Gap to #1: §700,259. 5 quarters left to take #1.",
    );
  });
});

describe("formatGameOverSubtitle", () => {
  it("celebrates a completed Sprint victory at Q10", () => {
    expect(formatGameOverSubtitle(gameOver())).toBe(
      "Congratulations, Test Co! You finished #1 of 4 companies at Q10. Sprint won — you took the top spot at the final quarter.",
    );
  });

  it("reports the true rank for a completed non-victory Sprint run", () => {
    expect(
      formatGameOverSubtitle(
        gameOver({ outcome: outcome("placed", 3), turn: 11 }),
      ),
    ).toBe(
      "Test Co, you finished #3 of 4 companies at Q10. The Sprint is over; take another run at #1.",
    );
  });

  it("keeps an early Sprint loss winnable instead of using the finale copy", () => {
    expect(
      formatGameOverSubtitle(
        gameOver({ outcome: outcome("placed", 2), turn: 4 }),
      ),
    ).toBe(
      "Test Co, you finished #2 of 4 companies. The top spot is still within reach.",
    );
  });

  it("does not call a bankruptcy at Q10 a close finish", () => {
    // TurnSimulator advances the clock to 11 after the Q10 report and keeps
    // gameOverReason "bankruptcy" (see TurnSimulator bankruptcy precedence),
    // so the formatter sees turn 11 here.
    expect(
      formatGameOverSubtitle(
        gameOver({
          turn: 11,
          gameOverReason: "bankruptcy",
          outcome: outcome("bankruptcy", 4),
        }),
      ),
    ).toBe("Test Co has gone bankrupt after 10 turns.");
  });

  it("does not claim a Sprint finale when bankruptcy ends the run early", () => {
    expect(
      formatGameOverSubtitle(
        gameOver({
          turn: 3,
          maxTurns: 10,
          gameOverReason: "bankruptcy",
          outcome: outcome("bankruptcy", 3),
        }),
      ),
    ).toBe("Test Co has gone bankrupt after 2 turns.");
  });

  it("does not claim a Sprint finale for an early victory via a shortened game", () => {
    expect(formatGameOverSubtitle(gameOver({ turn: 3, maxTurns: 3 }))).toBe(
      "Congratulations, Test Co! You finished #1 of 4 companies.",
    );
  });

  it("preserves legacy copy for non-Sprint presets", () => {
    expect(
      formatGameOverSubtitle(
        gameOver({ gameSize: "standard", turn: 46, maxTurns: 45 }),
      ),
    ).toBe("Congratulations, Test Co! You finished #1 of 4 companies.");
  });
});
