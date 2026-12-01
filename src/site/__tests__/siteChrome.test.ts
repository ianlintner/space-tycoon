import { describe, expect, it } from "vitest";
import {
  NAV_ITEMS,
  isDevOrDebug,
  resolveQaMode,
  visibleNavItems,
} from "../siteChrome.ts";

describe("resolveQaMode", () => {
  it("returns dev for a Vite dev build regardless of the query string", () => {
    expect(resolveQaMode("", true)).toBe("dev");
    expect(resolveQaMode("?debug=0", true)).toBe("dev");
  });

  it("returns debug in a production build only for ?debug=1", () => {
    expect(resolveQaMode("?debug=1", false)).toBe("debug");
    expect(resolveQaMode("?foo=1&debug=1", false)).toBe("debug");
  });

  it("returns null in a production build without the debug opt-in", () => {
    expect(resolveQaMode("", false)).toBeNull();
    expect(resolveQaMode("?debug=0", false)).toBeNull();
    expect(resolveQaMode("?debug=true", false)).toBeNull();
  });

  it("treats boolean dev chrome as the inverse of a null QA mode", () => {
    expect(isDevOrDebug(null)).toBe(false);
    expect(isDevOrDebug("dev")).toBe(true);
    expect(isDevOrDebug("debug")).toBe(true);
  });
});

describe("visibleNavItems", () => {
  it("keeps the portrait QA tab when dev chrome is enabled", () => {
    const items = visibleNavItems(true);
    expect(items.map((item) => item.id)).toContain("portrait-qa");
    expect(items).toEqual(NAV_ITEMS);
  });

  it("omits the portrait QA tab when dev chrome is disabled", () => {
    const items = visibleNavItems(false);
    expect(items.map((item) => item.id)).not.toContain("portrait-qa");
    expect(items.map((item) => item.id)).toEqual(
      NAV_ITEMS.filter((item) => item.id !== "portrait-qa").map(
        (item) => item.id,
      ),
    );
  });

  it("does not mutate the shared nav list", () => {
    const before = NAV_ITEMS.map((item) => item.id);
    visibleNavItems(false);
    expect(NAV_ITEMS.map((item) => item.id)).toEqual(before);
  });
});
