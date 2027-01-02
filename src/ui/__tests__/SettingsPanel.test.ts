import { describe, it, expect } from "vitest";
import { nextTabFocusIndex } from "../SettingsPanel.ts";

describe("SettingsPanel tab focus cycling", () => {
  it("Tab from no focus lands on the first tab", () => {
    expect(nextTabFocusIndex(-1, 3, false)).toBe(0);
  });
  it("Shift+Tab from no focus lands on the last tab", () => {
    expect(nextTabFocusIndex(-1, 3, true)).toBe(2);
  });
  it("Tab advances and wraps", () => {
    expect(nextTabFocusIndex(0, 3, false)).toBe(1);
    expect(nextTabFocusIndex(2, 3, false)).toBe(0);
  });
  it("Shift+Tab moves backwards and wraps", () => {
    expect(nextTabFocusIndex(1, 3, true)).toBe(0);
    expect(nextTabFocusIndex(0, 3, true)).toBe(2);
  });
  it("returns -1 when there are no tabs", () => {
    expect(nextTabFocusIndex(0, 0, false)).toBe(-1);
  });
});
