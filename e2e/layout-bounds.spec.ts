import { test, expect } from "./fixtures/sft.ts";
import type { Page } from "@playwright/test";
import type * as Phaser from "phaser";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Regression net for PLAYABLE.md's "decent look everywhere" line.
 *
 * Every case asserts that `__sft.layout.textOverflows()` reports zero visible
 * text objects escaping the 1280x720 camera viewport or their nearest panel
 * bounds owner. Later ST-LOOK tickets add one-line entries to SCENE_CASES —
 * no new test bodies — for GameHUD + GalaxyMap, TechTree, MainMenu, GameOver.
 *
 * The HUD case additionally guards the turn-1 legibility fixes: the two
 * top-right hint blocks must not overlap, the player empire name must render
 * in full, and the marquee ticker's text must stay inside the viewport
 * vertically.
 */

const VIEWPORT = { width: 1280, height: 720 };
const SEED = 20261130;

interface LayoutSceneCase {
  name: string;
  scene: string;
  preset?: "quick" | "standard" | "epic";
  /** Optional scene init payload, for later tickets. */
  data?: object;
  /** Optional named capture for the PR's before/after evidence. */
  capture?: string;
  /** Boot a real turn-1 campaign before switching scenes. */
  setup?: "started-game" | "game-over";
  viewport?: { width: number; height: number };
  hud?: boolean;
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
  {
    name: "hud-turn1-1280",
    scene: "GameHUDScene",
    setup: "started-game",
    capture: "st-look-2-hud-1280",
    hud: true,
  },
  {
    name: "hud-turn1-1366",
    scene: "GameHUDScene",
    setup: "started-game",
    viewport: { width: 1366, height: 768 },
    capture: "st-look-2-hud-1366",
    hud: true,
  },
  {
    name: "techtree-1280",
    scene: "TechTreeScene",
    setup: "started-game",
    capture: "st-look-3-techtree-1280",
  },
  {
    name: "menu-1280",
    scene: "MainMenuScene",
    capture: "st-look-3-menu-1280",
  },
  {
    name: "menu-1366",
    scene: "MainMenuScene",
    viewport: { width: 1366, height: 768 },
  },
  {
    name: "gameover-1280",
    scene: "GameOverScene",
    setup: "game-over",
    capture: "st-look-3-gameover-1280",
  },
];

const ARTIFACT_DIR =
  process.env.SFT_LOOK_ARTIFACT_DIR ??
  path.join(process.cwd(), "docs", "pr-screenshots", "st-look-2");
const CAPTURE_PHASE = process.env.SFT_LOOK_CAPTURE_PHASE ?? "before";

interface TextRect {
  scene: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Read the current Phaser text objects straight from the QA game handle. */
async function hudTexts(page: Page): Promise<{
  texts: TextRect[];
  playerEmpireName: string;
  gameHeight: number;
}> {
  return page.evaluate(() => {
    const game = (window as unknown as { __SFT_GAME: Phaser.Game }).__SFT_GAME;
    const state = (
      window as unknown as { __sft: { state: () => unknown } }
    ).__sft.state() as {
      playerEmpireId: string;
      galaxy: { empires: { id: string; name: string }[] };
    };
    const playerEmpireName =
      state.galaxy.empires.find((e) => e.id === state.playerEmpireId)?.name ??
      "";
    const texts: TextRect[] = [];
    const visit = (obj: Phaser.GameObjects.GameObject, scene: string) => {
      const candidate = obj as Phaser.GameObjects.Text;
      if (candidate.type === "Text" && candidate.text && candidate.visible) {
        const b = candidate.getBounds();
        texts.push({
          scene,
          text: candidate.text,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
        });
      }
      const parent = obj as Phaser.GameObjects.Container;
      if (parent.list) for (const child of parent.list) visit(child, scene);
    };
    for (const s of game.scene.getScenes(true)) {
      for (const o of s.children.list) visit(o, s.scene.key);
    }
    return {
      texts,
      playerEmpireName,
      gameHeight: game.scale.gameSize.height,
    };
  });
}

function intersects(a: TextRect, b: TextRect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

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

test.describe("Layout bounds", () => {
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
      await page.setViewportSize(sceneCase.viewport ?? VIEWPORT);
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
      if (sceneCase.setup === "started-game") {
        await sft.seed(SEED);
        await sft.actions.newGame(SEED);
        await page.waitForTimeout(800);
        await sft.clickIfPresent("btn-launch");
        await page.waitForTimeout(800);
        await sft.actions.closeModal();
        await page.waitForTimeout(300);
      }
      if (sceneCase.setup === "game-over") {
        await sft.seed(SEED);
        await sft.actions.newGame(SEED);
        await page.waitForTimeout(800);
        await sft.clickIfPresent("btn-launch");
        await page.waitForTimeout(800);
        await sft.actions.closeModal();
        await sft.actions.forceGameOver("completed", {
          keepAdviserSecret: true,
        });
      } else {
        await sft.actions.openScene(sceneCase.scene, sceneCase.data);
      }
      await sft.readyWithWidgets();
      // HUD boot can queue a storyteller "Incoming Transmission" modal after
      // the setup modal; dismiss both so captures show the actual chrome.
      await sft.actions.closeModal();
      await page.waitForTimeout(250);
      await sft.actions.closeModal();
      await page.waitForTimeout(250);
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

      if (sceneCase.hud) {
        const { texts, playerEmpireName, gameHeight } = await hudTexts(page);
        const mapHint = texts.find((t) => t.text.startsWith("Scroll zoom"));
        const actionPrompt = texts.find((t) =>
          t.text.startsWith("Open Routes"),
        );
        expect(mapHint, "turn-1 map hint").toBeDefined();
        expect(actionPrompt, "turn-1 action prompt").toBeDefined();
        expect(
          intersects(mapHint!, actionPrompt!),
          `top-right hints overlap: ${JSON.stringify({ mapHint, actionPrompt })}`,
        ).toBe(false);

        expect(playerEmpireName).not.toBe("");
        const empireNameText = texts.find((t) =>
          t.text.replace(/\n/g, " ").includes(playerEmpireName),
        );
        expect(
          empireNameText,
          `player empire name ${JSON.stringify(playerEmpireName)} must render in full`,
        ).toBeDefined();
        expect(empireNameText!.text).not.toContain("…");

        const tickerText = texts.find((t) => t.text.startsWith("[TOP]"));
        expect(tickerText, "news ticker text").toBeDefined();
        expect(tickerText!.y).toBeGreaterThanOrEqual(0);
        expect(
          tickerText!.y + tickerText!.height,
          `ticker clipped below the viewport (height=${gameHeight})`,
        ).toBeLessThanOrEqual(gameHeight);
      }
    });
  }
});
