import { describe, it, expect } from "vitest";
import {
  layoutOptionCard,
  layoutChoiceStack,
  computeDialoguePanelHeight,
  estimateWrappedLines,
} from "../DialogueModal.ts";

describe("DialogueModal choice-card geometry", () => {
  const multiLine = {
    label: 34, // two-line "Decline — fund your own marketing instead."
    desc: 15,
    chips: 20,
  };

  it("pushes desc below labelText.height with no bounding-box overlap", () => {
    const layout = layoutOptionCard(multiLine);
    expect(layout.descY).toBe(8 + multiLine.label + 4);
    expect(layout.descY).toBeGreaterThanOrEqual(8 + multiLine.label);
    // The label box ends at 8 + label; desc starts strictly after it.
    expect(8 + multiLine.label).toBeLessThan(layout.descY);
    expect(layout.chipsY).toBeGreaterThanOrEqual(
      layout.descY + multiLine.desc + 6,
    );
    expect(layout.cardH).toBeGreaterThanOrEqual(
      layout.chipsY + multiLine.chips + 10,
    );
  });

  it("expands the card for multi-line headings and wraps chips below desc", () => {
    const short = layoutOptionCard({ label: 17, desc: 15, chips: 20 });
    const long = layoutOptionCard(multiLine);
    expect(long.cardH).toBeGreaterThan(short.cardH);
    expect(long.chipsY).toBe(8 + multiLine.label + 4 + multiLine.desc + 6);
  });

  it("keeps a minimum height for short options with no chips", () => {
    expect(layoutOptionCard({ label: 17, desc: 0, chips: 0 }).cardH).toBe(88);
  });

  it("stacks cards using cumulative measured heights, not a fixed stride", () => {
    const stack = layoutChoiceStack([
      multiLine,
      { label: 17, desc: 30, chips: 20 },
    ]);
    expect(stack.cards).toHaveLength(2);
    expect(stack.totalH).toBe(stack.cards[0].cardH + 8 + stack.cards[1].cardH);
  });

  it("grows the panel with the measured body and choice stack", () => {
    const small = computeDialoguePanelHeight({
      showChoices: true,
      bodyTextH: 40,
      stackH: 176,
      viewportH: 900,
    });
    const tall = computeDialoguePanelHeight({
      showChoices: true,
      bodyTextH: 120,
      stackH: 400,
      viewportH: 900,
    });
    expect(tall.panelH).toBeGreaterThan(small.panelH);
    expect(tall.panelH).toBeLessThanOrEqual(852);
    expect(tall.panelY).toBeGreaterThanOrEqual(24);
  });

  it("estimates wrapped lines deterministically", () => {
    expect(estimateWrappedLines("", 200, 14)).toBe(0);
    expect(estimateWrappedLines("a\nb", 200, 14)).toBe(2);
    expect(estimateWrappedLines("x".repeat(100), 100, 14)).toBeGreaterThan(1);
  });
});
import {
  openSfxKeyForVariant,
  resultSfxKey,
  classifyOutcome,
} from "../DialogueModal.ts";

describe("DialogueModal helpers", () => {
  describe("openSfxKeyForVariant", () => {
    it("returns dialogue_open_<variant>", () => {
      expect(openSfxKeyForVariant("standard")).toBe("dialogue_open_standard");
      expect(openSfxKeyForVariant("news")).toBe("dialogue_open_news");
      expect(openSfxKeyForVariant("alert")).toBe("dialogue_open_alert");
      expect(openSfxKeyForVariant("memo")).toBe("dialogue_open_memo");
    });
  });

  describe("resultSfxKey", () => {
    it("returns result_<tier>_<category> for positive/negative", () => {
      expect(resultSfxKey("positive", "operational")).toBe(
        "result_positive_operational",
      );
      expect(resultSfxKey("negative", "financial")).toBe(
        "result_negative_financial",
      );
    });

    it("returns null for neutral tier (caller falls back to ui_confirm)", () => {
      expect(resultSfxKey("neutral", "operational")).toBeNull();
    });

    it("falls back to narrative category when undefined", () => {
      expect(resultSfxKey("positive", undefined)).toBe(
        "result_positive_narrative",
      );
    });
  });

  describe("classifyOutcome re-export", () => {
    it("returns the same tiers as the source helper", () => {
      expect(classifyOutcome(70)).toBe("positive");
      expect(classifyOutcome(50)).toBe("neutral");
      expect(classifyOutcome(10)).toBe("negative");
    });
  });
});
