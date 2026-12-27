import { describe, it, expect } from "vitest";
import type * as Phaser from "phaser";
import { loadImageAsset, pickImageUrl } from "../imageUrls.ts";

/**
 * The WebP choice is the whole budget: the six planet PNGs alone are
 * ~12.9 MB, over the 8 MiB pre-New-Game limit. Every browser that runs
 * Phaser 4 decodes WebP, so the loader hands Phaser the WebP URL and never
 * the `[webp, png]` pair (which Phaser treats as image + normal map and
 * downloads both).
 */
describe("pickImageUrl", () => {
  const urls = ["a.webp", "a.png"] as const;

  it("chooses the WebP URL by default", () => {
    expect(pickImageUrl(urls)).toBe("a.webp");
  });

  it("still offers the PNG fallback when a caller disables WebP", () => {
    expect(pickImageUrl(urls, false)).toBe("a.png");
  });
});

describe("loadImageAsset", () => {
  function fakeScene() {
    const calls: Array<{ key: string; url: unknown }> = [];
    const scene = {
      load: {
        image(key: string, url: unknown) {
          calls.push({ key, url });
        },
      },
    } as unknown as Phaser.Scene;
    return { scene, calls };
  }

  it("hands Phaser exactly one URL, never the [webp, png] pair", () => {
    const { scene, calls } = fakeScene();
    loadImageAsset(scene, "planet:core", ["p.webp", "p.png"]);
    expect(calls).toEqual([{ key: "planet:core", url: "p.webp" }]);
  });

  it("uses the PNG URL when the caller says WebP is unsupported", () => {
    const { scene, calls } = fakeScene();
    loadImageAsset(scene, "planet:core", ["p.webp", "p.png"], false);
    expect(calls).toEqual([{ key: "planet:core", url: "p.png" }]);
  });
});
