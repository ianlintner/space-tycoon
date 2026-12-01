import { test, expect } from "./fixtures/sft.ts";
import type { Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Regression net for PLAYABLE.md's "decent look everywhere" line.
 *
 * Every case asserts that `__sft.layout.textOverflows()` reports zero visible
 * text objects escaping the 1280x720 camera viewport or their nearest panel
 * bounds owner. Later ST-LOOK tickets add one-line entries to SCENE_CASES —
 * no new test bodies — for GameHUD + GalaxyMap, TechTree, MainMenu, GameOver.
 */

const VIEWPORT = { width: 1280, height: 720 };

interface LayoutSceneCase {
  name: string;
  scene: string;
  preset?: "quick" | "standard" | "epic";
  /** Optional scene init payload, for later tickets. */
  data?: object;
  /** Optional named capture for the PR's before/after evidence. */
  capture?: string;
}

const SCENE_CASES: LayoutSceneCase[] = [
  {
    name: "setup-quick",
    scene: "GalaxySetupScene",
    preset: "quick",
    capture: "st-look-1-setup-1280",
  },
  { name: "setup-standard", scene: "GalaxySetupScene", preset: "standard" },
  { name: "setup-epic", scene: "GalaxySetupScene", preset: "epic" },
  // Later ST-LOOK tickets: add one line per scene, e.g.
  // { name: "hud", scene: "GameHUDScene" },
  // { name: "tech", scene: "TechTreeScene" },
  // { name: "menu", scene: "MainMenuScene" },
  // { name: "gameover", scene: "GameOverScene" },
];

const ARTIFACT_DIR =
  process.env.SFT_LOOK_ARTIFACT_DIR ??
  path.join(process.cwd(), "docs", "pr-screenshots", "st-look-1");
const CAPTURE_PHASE = process.env.SFT_LOOK_CAPTURE_PHASE ?? "before";

/** Detach the game from the marketing layout so Phaser owns the viewport. */
async function detachGameContainer(page: Page): Promise<void> {
  await page.evaluate(() => {
    const container = document.getElementById("game-container");
    if (!container) return;
    if (container.dataset.layoutBoundsDetached === "1") return;
    Array.from(document.body.children).forEach((el) => {
      if (el.id !== "game-container" && el !== container.parentElement) {
        (el as HTMLElement).style.display = "none";
      }
    });
    document.body.appendChild(container);
    container.style.cssText =
      "position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 99999 !important; margin: 0 !important; padding: 0 !important; border: 0 !important;";
    document.documentElement.style.cssText = "margin: 0; padding: 0;";
    document.body.style.cssText = "margin: 0; padding: 0; overflow: hidden;";
    container.dataset.layoutBoundsDetached = "1";
  });
}

async function settleResize(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(200);
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(600);
}

test.describe("Layout bounds at 1280x720", () => {
  test.beforeAll(() => {
    if (!fs.existsSync(ARTIFACT_DIR)) {
      fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    }
  });

  for (const sceneCase of SCENE_CASES) {
    test(`${sceneCase.name}: no text outside its panel or the viewport`, async ({
      page,
      sft,
    }) => {
      await page.setViewportSize(VIEWPORT);
      await sft.ready();
      // BootScene keeps a right-aligned loading stack positioned from the
      // pre-resize viewport. Wait for it to hand off before measuring text.
      await page.waitForFunction(
        () =>
          (window.__sft?.currentScene().active ?? []).includes("MainMenuScene"),
        undefined,
        { timeout: 30_000 },
      );
      await detachGameContainer(page);
      await sft.actions.openScene(sceneCase.scene, sceneCase.data);
      await sft.readyWithWidgets();
      if (sceneCase.preset) {
        await sft.click(`btn-${sceneCase.preset}`);
        await page.waitForTimeout(250);
      }
      await settleResize(page);

      if (sceneCase.capture) {
        await page.locator("#game-container").screenshot({
          path: path.join(
            ARTIFACT_DIR,
            `${sceneCase.capture}-${CAPTURE_PHASE}.png`,
          ),
        });
      }

      const overflows = await sft.textOverflows();
      expect(
        overflows,
        `text overflows in ${sceneCase.scene}:\n${JSON.stringify(overflows, null, 2)}`,
      ).toEqual([]);
    });
  }
});
