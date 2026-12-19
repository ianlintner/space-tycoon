import { test, expect } from "./fixtures/sft.ts";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Visual QA pass for the fluid layout work — verifies that core content scenes
 * reflow correctly when the browser viewport changes across desktop HD aspect
 * ratios. One screenshot per (resolution × scene) lands in
 * docs/pr-screenshots/pr-fluid-layout/.
 *
 * The dev server's main.ts uses a ResizeObserver on #game-container, so a
 * page.setViewportSize() call propagates to Phaser's scale.resize after the
 * observer fires. We wait a beat between size + scene-switch and screenshot
 * for the reflow to settle.
 *
 * Coverage is split into two tests:
 *   1. "in-game scenes" — one test per resolution; each bootstraps a game,
 *      then loops every scene. Includes scenes that need init data (planetId,
 *      systemId, AI sandbox config).
 *   2. "pre-game scenes" — captures the menus that only render before a game
 *      is started (MainMenu, GalaxySetup, SandboxSetup). Re-uses the same
 *      reparented #game-container trick.
 *
 * Scenes captured via dedicated __sft helpers (each in its own test below):
 *   - DilemmaScene        ←  __sft.actions.triggerDilemma()
 *   - GameOverScene       ←  __sft.actions.forceGameOver()
 *   - SimPlaybackScene    ←  __sft.actions.startSandboxPlayback({ seed, turns })
 *   - SimSummaryScene     ←  __sft.actions.startSandboxSummary({ seed, turns })
 *
 * Scenes intentionally not screenshotted:
 *   - GameHUDScene — the in-game HUD is a persistent overlay rendered above
 *     every other content scene, so its layout is already implicitly captured
 *     in every in-game screenshot above. A dedicated "HUD on its own" shot
 *     wouldn't reflect how players ever see it; the test concept simply
 *     doesn't apply to overlays.
 */

interface Resolution {
  label: string;
  width: number;
  height: number;
}

const RESOLUTIONS: Resolution[] = [
  { label: "1366x768", width: 1366, height: 768 }, // common laptop 16:9
  { label: "1920x1080", width: 1920, height: 1080 }, // FHD 16:9 baseline
  { label: "1920x1200", width: 1920, height: 1200 }, // 16:10
  { label: "2560x1440", width: 2560, height: 1440 }, // QHD 16:9
  { label: "3440x1440", width: 3440, height: 1440 }, // 21:9 ultra-wide
  { label: "390x844", width: 390, height: 844 }, // phone portrait (prompt)
  { label: "844x390", width: 844, height: 390 }, // phone landscape
];

/**
 * Scenes captured while a game is in progress. Most open via plain
 * `actions.openScene(key)`; a few need init data (PlanetDetail wants a
 * planetId, SystemMap wants a systemId, AISandbox wants a config payload).
 * The data factory runs inside the page context and reads from gameStore.
 */
interface InGameSceneSpec {
  key: string;
  /** Optional payload computed on the page side; receives no args. */
  dataScript?: string;
}

const IN_GAME_SCENES: InGameSceneSpec[] = [
  // Original priority five
  { key: "RoutesScene" },
  { key: "FleetScene" },
  { key: "MarketScene" },
  { key: "FinanceScene" },
  { key: "CompetitionScene" },
  // Newly-migrated content scenes
  { key: "EmpireScene" },
  { key: "TechTreeScene" },
  { key: "ContractsScene" },
  { key: "DiplomacyScene" },
  { key: "GalaxyMapScene" },
  { key: "StationBuilderScene" },
  // PlanetDetailScene + SystemMapScene removed in the galaxy refactor — planet
  // detail is now a panel on GalaxyMapScene, system view is a modal. No
  // standalone scene to capture.
  {
    key: "AISandboxScene",
    dataScript: `({
      seed: 2026,
      gameSize: "quick",
      galaxyShape: "spiral",
      companyCount: 4,
      speed: "paused",
      logLevel: "summary",
    })`,
  },
  // Captured after end-of-turn so state.history has a TurnResult to render.
  { key: "TurnReportScene" },
];

const PRE_GAME_SCENES = [
  "MainMenuScene",
  "GalaxySetupScene",
  "SandboxSetupScene",
] as const;

const OUT_DIR = path.join(
  process.cwd(),
  "docs",
  "pr-screenshots",
  "pr-fluid-layout",
);

/**
 * Reparents #game-container to <body> and stretches it to the viewport so
 * page.setViewportSize() drives Phaser's resize pipeline directly, free of
 * the marketing site's column layout. Idempotent.
 */
async function detachGameContainer(
  page: import("@playwright/test").Page,
): Promise<void> {
  await page.evaluate(() => {
    const container = document.getElementById("game-container");
    if (!container) return;
    if (container.dataset.fluidLayoutDetached === "1") return;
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
    container.dataset.fluidLayoutDetached = "1";
  });
}

/** Nudge the resize pipeline so Phaser sees the new viewport. */
async function settleResize(
  page: import("@playwright/test").Page,
): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("resize"));
  });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("resize"));
  });
  // Long enough for: rAF → updateLayout → scale.resize → scene reflow.
  await page.waitForTimeout(800);
}

function screenshotPath(resolution: string, sceneKey: string): string {
  return path.join(
    OUT_DIR,
    `${resolution}-${sceneKey.replace(/Scene$/, "").toLowerCase()}.png`,
  );
}

/**
 * Bootstrap a started game with a deterministic seed and detach the game
 * container so viewport changes drive Phaser's resize pipeline. Returns the
 * game-container locator for screenshotting.
 */
async function bootstrapStartedGame(
  page: import("@playwright/test").Page,
  sft: import("./fixtures/SftDriver.ts").SftDriver,
  seed = 2026,
): Promise<import("@playwright/test").Locator> {
  await sft.seed(seed);
  await sft.actions.newGame(seed);
  await sft.readyWithWidgets();
  await sft.clickIfPresent("btn-launch");
  await page.waitForTimeout(500);
  await detachGameContainer(page);
  return page.locator("#game-container");
}

test.describe("Fluid layout visual QA", () => {
  test.beforeAll(() => {
    if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  });

  test("phone sizes: portrait prompt and landscape canvas fill", async ({
    page,
    sft,
  }) => {
    test.setTimeout(120_000);
    await sft.ready();

    // Portrait: the site chrome stays readable, but the game strip is covered
    // by an actionable rotate/full-screen prompt.
    await page.setViewportSize({ width: 390, height: 844 });
    await settleResize(page);
    const prompt = page.locator("[data-phone-prompt]");
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText(
      "Rotate your phone or tap Full Screen to play",
    );
    await expect(prompt.locator("[data-phone-fullscreen]")).toBeVisible();
    await expect(page.locator(".hero-copy h1")).toBeVisible();

    // Landscape: no prompt, and the canvas fills the available height.
    await page.setViewportSize({ width: 844, height: 390 });
    await settleResize(page);
    await expect(prompt).toBeHidden();
    const canvas = page.locator("#game-container canvas");
    const box = await canvas.boundingBox();
    const viewportHeight = await page.evaluate(() => window.innerHeight);
    expect(box, "canvas has a bounding box at 844x390").not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(viewportHeight * 0.9);
  });

  test("RoutesScene: readable table and range indicator at desktop and 844x390", async ({
    page,
    sft,
  }) => {
    test.setTimeout(300_000);
    const proofDir = path.join(
      process.cwd(),
      "docs",
      "pr-screenshots",
      "pr-audit-polish-3",
    );
    fs.mkdirSync(proofDir, { recursive: true });

    await sft.seed(2026);
    await sft.actions.newGame(2026);
    await sft.readyWithWidgets();
    await sft.clickIfPresent("btn-launch");
    await page.waitForTimeout(800);
    await detachGameContainer(page);
    const gameContainer = page.locator("#game-container");

    for (const res of [
      { label: "1440x900", width: 1440, height: 900 },
      { label: "1280x720", width: 1280, height: 720 },
      { label: "844x390", width: 844, height: 390 },
    ]) {
      await page.setViewportSize({ width: res.width, height: res.height });
      await settleResize(page);
      await sft.actions.openScene("RoutesScene");
      await page.waitForTimeout(700);
      expect((await sft.currentScene()).active).toContain("RoutesScene");
      // Selecting the first finder row must populate the lower-left panel.
      const selected = await page.evaluate(() => {
        const scene = (
          window as unknown as { __SFT_GAME: Phaser.Game }
        ).__SFT_GAME.scene.getScene("RoutesScene") as Phaser.Scene & {
          selectFirstFinderRow(): boolean;
        };
        return scene.selectFirstFinderRow();
      });
      expect(selected, "first finder row is selectable").toBe(true);
      await page.waitForTimeout(150);

      const metrics = await page.evaluate(() => {
        const game = (window as unknown as { __SFT_GAME?: Phaser.Game })
          .__SFT_GAME;
        if (!game) return null;
        const scene = game.scene.getScene("RoutesScene") as Phaser.Scene & {
          finderScrollFrame?: { width: number; height: number };
          finderRange?: Phaser.GameObjects.Text;
          createSelectedBtn?: Phaser.GameObjects.Container;
        };
        if (!scene) return null;
        const frame = scene.finderScrollFrame;
        const range = scene.finderRange;
        const cta = scene.createSelectedBtn;
        return {
          canvasWidth: scene.scale.width,
          canvasHeight: scene.scale.height,
          frameWidth: frame?.width ?? 0,
          frameHeight: frame?.height ?? 0,
          rangeText: range?.text ?? "",
          ctaBounds: cta
            ? { x: cta.x, y: cta.y, w: cta.width, h: cta.height }
            : null,
          portraitTitle:
            (
              scene as Phaser.Scene & {
                portrait?: { nameLabel?: Phaser.GameObjects.Text };
              }
            ).portrait?.nameLabel?.text ?? "",
        };
      });
      expect(metrics, "RoutesScene exposes its finder layout").not.toBeNull();
      expect(metrics!.frameWidth).toBeGreaterThan(300);
      expect(metrics!.frameHeight).toBeGreaterThan(120);
      expect(metrics!.frameWidth).toBeLessThan(metrics!.canvasWidth);
      expect(metrics!.ctaBounds).not.toBeNull();
      expect(metrics!.ctaBounds!.x + metrics!.ctaBounds!.w).toBeLessThanOrEqual(
        metrics!.canvasWidth + 12,
      );
      expect(metrics!.ctaBounds!.y + metrics!.ctaBounds!.h).toBeLessThanOrEqual(
        metrics!.canvasHeight + 12,
      );
      expect(
        metrics!.portraitTitle,
        "sidebar shows details for the highlighted route",
      ).toContain("→");

      // ── Scroll behavior: emit a real wheel event over the finder table and
      // assert the ScrollFrame's scroll offset advances AND the range label
      // moves off row 1, proving the chrome tracks the actual viewport. ──
      const scrollProbe = await page.evaluate<
        | { skipped: true; maxScroll: number }
        | {
            skipped: false;
            maxScroll: number;
            before: number;
            after: number;
            rangeAfter: string;
          }
        | null
      >(() => {
        const game = (window as unknown as { __SFT_GAME?: Phaser.Game })
          .__SFT_GAME;
        const scene = game?.scene.getScene("RoutesScene") as
          | (Phaser.Scene & {
              finderScrollFrame?: {
                getScrollY: () => number;
                getMaxScroll: () => number;
                getWorldTransformMatrix: () => { tx: number; ty: number };
                width: number;
                height: number;
              };
              finderRange?: Phaser.GameObjects.Text;
            })
          | null;
        const frame = scene?.finderScrollFrame;
        if (!frame) return null;
        const max = frame.getMaxScroll();
        if (max <= 0) {
          return { skipped: true, maxScroll: max };
        }
        const before = frame.getScrollY();
        const rect = game!.canvas.getBoundingClientRect();
        const sx = game!.scale.width / rect.width;
        const sy = game!.scale.height / rect.height;
        const m = frame.getWorldTransformMatrix();
        // A point inside the finder viewport, in CSS pixels.
        const targetX = (m.tx + frame.width / 2) / sx;
        const targetY = (m.ty + frame.height / 2) / sy;
        const wheel = new WheelEvent("wheel", {
          deltaY: 120,
          clientX: targetX,
          clientY: targetY,
          bubbles: true,
        });
        game!.canvas.dispatchEvent(wheel);
        const after = frame.getScrollY();
        const rangeAfter = scene?.finderRange?.text ?? "";
        return {
          skipped: false,
          maxScroll: max,
          before,
          after,
          rangeAfter,
        };
      });

      if (scrollProbe?.skipped) {
        // Short layout may fit all rows; then there is nothing to scroll.
        // Assert the range label is empty in that case (no false affordance).
        expect(scrollProbe.maxScroll).toBe(0);
        expect(metrics!.rangeText).toBe("");
      } else {
        expect(scrollProbe).not.toBeNull();
        expect(
          scrollProbe!.after,
          "wheel scroll advances the ScrollFrame offset",
        ).toBeGreaterThan(scrollProbe!.before);
        // The range label must report a scrolled (non-"row 1") range once the
        // viewport has moved, proving the chrome tracks the real offset.
        expect(scrollProbe!.rangeAfter).toMatch(
          /Showing (?!1–)\d+–\d+ of \d+ · Scroll/,
        );
      }
      await gameContainer.screenshot({
        path: path.join(proofDir, `routes-${res.label}.png`),
      });
    }
  });

  // One test per resolution (instead of one 7x13 mega-loop) so a slow CI
  // runner only has to fit ~13 scene captures into each test's budget, a
  // failure names the resolution, and the two shards' workers can balance them.
  for (const res of RESOLUTIONS) {
    test(`captures in-game scenes at ${res.label}`, async ({ page, sft }) => {
      test.setTimeout(300_000);

      // Bootstrap a started game once per resolution; scene switches then
      // reuse it so we don't pay the new-game wizard cost per scene.
      await sft.seed(2026);
      await sft.actions.newGame(2026);

      await sft.readyWithWidgets();
      const launched = await sft.clickIfPresent("btn-launch");
      if (!launched) {
        console.warn("btn-launch not found at startup");
      }
      await page.waitForTimeout(800);

      // Play one turn so scenes that read history (Finance, Competition,
      // TurnReport) have something to render.
      await sft.readyWithWidgets();
      await page.evaluate(() => {
        const game = window.__SFT_GAME;
        if (!game) return;
        const hud = game.scene.getScene("GameHUDScene") as
          | (Phaser.Scene & { handleEndTurn?: () => void })
          | null;
        hud?.handleEndTurn?.();
      });
      await page.waitForTimeout(1500);
      await sft.actions.closeModal();
      await page.waitForTimeout(300);

      await detachGameContainer(page);
      const gameContainer = page.locator("#game-container");

      await page.setViewportSize({ width: res.width, height: res.height });
      await settleResize(page);

      for (const spec of IN_GAME_SCENES) {
        const data = spec.dataScript
          ? await page.evaluate<Record<string, unknown>>(spec.dataScript)
          : undefined;
        await sft.actions.openScene(spec.key, data);
        // AISandboxScene boots a runner that paints frames asynchronously;
        // give it a touch more settle time than the static content scenes.
        await page.waitForTimeout(spec.key === "AISandboxScene" ? 900 : 500);

        const sceneNow = await sft.currentScene();
        expect(
          sceneNow.active.includes(spec.key),
          `expected ${spec.key} active at ${res.label}`,
        ).toBe(true);

        await gameContainer.screenshot({
          path: screenshotPath(res.label, spec.key),
        });
      }

      console.log(
        `✅ Fluid-layout in-game screenshots (${res.label}) saved → ${OUT_DIR}`,
      );
    });
  }

  test("captures pre-game menu scenes at every HD resolution", async ({
    page,
    sft,
  }) => {
    test.setTimeout(240_000);

    // No newGame() — we stay on MainMenuScene so GalaxySetup/SandboxSetup
    // open as fresh setup wizards rather than mid-campaign.
    await sft.ready();
    await page.waitForTimeout(300);

    await detachGameContainer(page);
    const gameContainer = page.locator("#game-container");

    for (const res of RESOLUTIONS) {
      await page.setViewportSize({ width: res.width, height: res.height });
      await settleResize(page);

      for (const sceneKey of PRE_GAME_SCENES) {
        await sft.actions.openScene(sceneKey);
        await page.waitForTimeout(500);

        const sceneNow = await sft.currentScene();
        expect(
          sceneNow.active.includes(sceneKey),
          `expected ${sceneKey} active at ${res.label}`,
        ).toBe(true);

        await gameContainer.screenshot({
          path: screenshotPath(res.label, sceneKey),
        });
      }
    }

    console.log(`✅ Fluid-layout pre-game screenshots saved → ${OUT_DIR}`);
  });

  // DilemmaScene was unified into the in-scene DialogueModal layer in
  // #337. There's no longer a standalone scene to assert "active" against;
  // dilemmas open as a modal on top of GameHUDScene's active content scene.

  test("captures GameOverScene at every HD resolution", async ({
    page,
    sft,
  }) => {
    test.setTimeout(240_000);

    const gameContainer = await bootstrapStartedGame(page, sft);

    for (const res of RESOLUTIONS) {
      await page.setViewportSize({ width: res.width, height: res.height });
      await settleResize(page);

      await sft.actions.forceGameOver("completed");
      // The score counter tween runs ~1.6s; wait it out so the screenshot
      // shows the final number rather than a half-rolled value.
      await page.waitForTimeout(2000);

      const sceneNow = await sft.currentScene();
      expect(
        sceneNow.active.includes("GameOverScene"),
        `expected GameOverScene active at ${res.label}`,
      ).toBe(true);

      await gameContainer.screenshot({
        path: screenshotPath(res.label, "GameOverScene"),
      });
    }

    console.log(`✅ Fluid-layout GameOverScene screenshots saved → ${OUT_DIR}`);
  });

  test("captures SimPlaybackScene at every HD resolution", async ({
    page,
    sft,
  }) => {
    test.setTimeout(240_000);

    const gameContainer = await bootstrapStartedGame(page, sft);

    for (const res of RESOLUTIONS) {
      await page.setViewportSize({ width: res.width, height: res.height });
      await settleResize(page);

      await sft.actions.startSandboxPlayback({ seed: 2026, turns: 8 });
      // Allow the scene to finish create() and lay out HUD chrome before
      // the timeScale=0 freeze takes effect — the 3D galaxy needs one frame
      // to paint its first ship sprites.
      await page.waitForTimeout(1200);

      const sceneNow = await sft.currentScene();
      expect(
        sceneNow.active.includes("SimPlaybackScene"),
        `expected SimPlaybackScene active at ${res.label}`,
      ).toBe(true);

      await gameContainer.screenshot({
        path: screenshotPath(res.label, "SimPlaybackScene"),
      });
    }

    console.log(
      `✅ Fluid-layout SimPlaybackScene screenshots saved → ${OUT_DIR}`,
    );
  });

  test("captures SimSummaryScene at every HD resolution", async ({
    page,
    sft,
  }) => {
    test.setTimeout(240_000);

    // No newGame() — SimSummaryScene operates on the SimulationResult passed
    // as init data, independent of gameStore.
    await sft.ready();
    await page.waitForTimeout(300);

    await detachGameContainer(page);
    const gameContainer = page.locator("#game-container");

    for (const res of RESOLUTIONS) {
      await page.setViewportSize({ width: res.width, height: res.height });
      await settleResize(page);

      await sft.actions.startSandboxSummary({ seed: 2026, turns: 8 });
      await page.waitForTimeout(700);

      const sceneNow = await sft.currentScene();
      expect(
        sceneNow.active.includes("SimSummaryScene"),
        `expected SimSummaryScene active at ${res.label}`,
      ).toBe(true);

      await gameContainer.screenshot({
        path: screenshotPath(res.label, "SimSummaryScene"),
      });
    }

    console.log(
      `✅ Fluid-layout SimSummaryScene screenshots saved → ${OUT_DIR}`,
    );
  });
});
