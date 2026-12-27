import { describe, it, expect } from "vitest";
import { shouldStartFileSfxLoad, type SfxKey } from "../AudioDirector.ts";

const KEY: SfxKey = "dialogue_open_standard";

describe("file-based SFX first-use loading", () => {
  it("starts a load for an unused file-backed key", () => {
    expect(shouldStartFileSfxLoad(KEY, new Map(), new Set(), new Map())).toBe(
      true,
    );
  });

  it("does not re-request a key whose buffer is already cached", () => {
    expect(
      shouldStartFileSfxLoad(KEY, new Map([[KEY, {}]]), new Set(), new Map()),
    ).toBe(false);
  });

  it("does not re-request a key with an in-flight load", () => {
    expect(
      shouldStartFileSfxLoad(
        KEY,
        new Map(),
        new Set(),
        new Map([[KEY, Promise.resolve(null)]]),
      ),
    ).toBe(false);
  });

  it("negatively caches a failed key so clicks cannot cause a retry storm", () => {
    for (let click = 0; click < 20; click++) {
      expect(
        shouldStartFileSfxLoad(KEY, new Map(), new Set([KEY]), new Map()),
      ).toBe(false);
    }
  });

  it("never loads keys that are synthesized rather than file-backed", () => {
    expect(
      shouldStartFileSfxLoad("ui_confirm", new Map(), new Set(), new Map()),
    ).toBe(false);
  });
});
