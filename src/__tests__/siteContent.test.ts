import { describe, expect, it } from "vitest";
import { GAME_LENGTH_PRESETS } from "../data/constants.ts";
import { HERO_METRICS, MANUAL_SECTIONS } from "../siteContent.ts";

describe("site game-length copy", () => {
  it("sources the hero mission length from the Sprint and default presets", () => {
    const mission = HERO_METRICS.find(
      (metric) => metric.label === "Mission Length",
    );
    expect(mission?.value).toBe(
      `Sprint ${GAME_LENGTH_PRESETS.sprint.maxTurns} quarters / Quick ${GAME_LENGTH_PRESETS.quick.maxTurns} quarters`,
    );
  });

  it("lists every preset length in the wrap-up section", () => {
    const wrapUp = MANUAL_SECTIONS.find(
      (section) => section.title === "6. Stick the landing",
    );
    expect(wrapUp?.summary).toContain("quarters");
    for (const preset of Object.values(GAME_LENGTH_PRESETS)) {
      expect(wrapUp?.summary).toContain(`${preset.maxTurns}`);
    }
  });

  it("never advertises a stale twenty-quarter run", () => {
    const copy = [
      ...HERO_METRICS.map((metric) => metric.value),
      ...MANUAL_SECTIONS.flatMap((section) => [
        section.summary,
        ...section.bullets,
      ]),
    ].join("\n");
    expect(copy.toLowerCase()).not.toContain("twenty quarters");
    expect(copy).not.toContain("20 quarters");
  });
});
