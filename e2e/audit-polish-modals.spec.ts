import { test, expect } from "./fixtures/sft.ts";
import type { Page } from "@playwright/test";

/**
 * AUDIT-POLISH-2 guards. All assertions read live Phaser object bounds from
 * the running game (read-only) and drive the real QA scene switch; no widget
 * is invoked through __sft.click, so we inspect exactly what a player sees.
 */

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PlaybackGeometry {
  active: string[];
  report: Rect | null;
  popups: Rect[];
  searchVisible: boolean | null;
}

async function playbackGeometry(page: Page): Promise<PlaybackGeometry> {
  return page.evaluate(() => {
    const game = window.__SFT_GAME as {
      scene: {
        getScene(key: string): {
          sys: { isActive(): boolean };
          children: { list: Phaser.GameObjects.GameObject[] };
          navDropdown?: { visible?: boolean };
        };
      };
    };
    const sim = game.scene.getScene("SimPlaybackScene");
    const galaxy = game.scene.getScene("GalaxyMapScene");
    const toRect = (obj: Phaser.GameObjects.GameObject): Rect | null => {
      const candidate = obj as unknown as {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
        visible?: boolean;
        list?: Phaser.GameObjects.GameObject[];
      };
      if (!candidate.visible) return null;
      if (candidate.width && candidate.height) {
        return {
          x: candidate.x ?? 0,
          y: candidate.y ?? 0,
          width: candidate.width,
          height: candidate.height,
        };
      }
      return null;
    };
    const report = sim?.rightPanelContainer
      ? toRect(sim.rightPanelContainer)
      : null;
    const popups: Rect[] = [];
    for (const obj of sim?.children?.list ?? []) {
      const candidate = obj as unknown as {
        type?: string;
        x?: number;
        y?: number;
        list?: Phaser.GameObjects.GameObject[];
      };
      if (candidate.type !== "Container" || !candidate.list) continue;
      const rects = candidate.list.map(toRect).filter(Boolean) as Rect[];
      if (rects.some((r) => r.width >= 300 && r.width <= 311)) {
        popups.push({
          x: candidate.x ?? 0,
          y: candidate.y ?? 0,
          width: 310,
          height: Math.max(...rects.map((r) => r.height)),
        });
      }
    }
    return {
      active: window.__sft!.currentScene().active,
      report,
      popups,
      searchVisible: galaxy?.navDropdown?.visible ?? null,
    };
  });
}

async function overlaps(a: Rect, b: Rect): Promise<boolean> {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

test.describe("AUDIT-POLISH-2 layout guards", () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
  ]) {
    test(`sim playback keeps event cards off the report and hides search @ ${viewport.width}x${viewport.height}`, async ({
      page,
      sft,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewport);
      await sft.ready();
      await sft.seed(20261219);
      await page.evaluate(() => window.__sft!.goToScene("SimPlaybackScene"));
      await page.waitForFunction(
        () => window.__sft?.currentScene().active.includes("SimPlaybackScene"),
        undefined,
        { timeout: 30_000 },
      );
      // Popups appear on scene-clock delays; poll until at least two have
      // entered the display list rather than sleeping a fixed duration.
      await expect
        .poll(async () => (await playbackGeometry(page)).popups.length, {
          timeout: 30_000,
          intervals: [200, 500],
        })
        .toBeGreaterThanOrEqual(2);

      const geometry = await playbackGeometry(page);
      expect(geometry.searchVisible).toBe(false);
      for (const popup of geometry.popups) {
        if (geometry.report) {
          expect(
            await overlaps(popup, geometry.report),
            "event card must not overlap FINANCIAL REPORT",
          ).toBe(false);
        }
        expect(popup.height).toBeGreaterThanOrEqual(76);
        expect(popup.y + popup.height).toBeLessThanOrEqual(
          viewport.height - 24,
        );
      }
      // Cards stack downward without intersecting each other.
      const sorted = [...geometry.popups].sort((a, b) => a.y - b.y);
      for (let i = 1; i < sorted.length; i++) {
        expect(await overlaps(sorted[i - 1], sorted[i])).toBe(false);
      }
    });
  }
});
