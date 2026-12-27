import { test, expect } from "./fixtures/sft.ts";

/**
 * Regression coverage for the adviser typewriter's player-facing skip path.
 *
 * The long "Ticket 1" visual spec taps the adviser body to finish Rex's
 * message before measuring it. If that hitZone handler regresses, the visual
 * spec would silently measure a partial (or empty) label. These tests prove
 * the public pointerdown path itself still works, independently of Phaser's
 * per-character timer.
 */

test.use({ hasTouch: true });

type QAWindow = {
  __sft?: {
    actions: { newGame(seed?: number): Promise<void> };
    clickIfPresent(id: string): unknown;
    currentScene(): { active: string[] };
  };
  __SFT_GAME?: {
    scene: { getScene(key: string): unknown };
  };
};

const TAUNT =
  "Rival One just undercut your freight lane and poached two of your contracts. They are bragging about it on every open channel. Do something about it, or they will be the ones writing the history of this sector.";

async function openHud(page: import("@playwright/test").Page) {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/?debug=1");
  await page.waitForFunction(
    () =>
      (window as unknown as QAWindow).__sft
        ?.currentScene()
        .active.includes("MainMenuScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );
  await page.evaluate(async () =>
    (window as unknown as QAWindow).__sft!.actions.newGame(4242),
  );
  await page.waitForFunction(
    () =>
      (window as unknown as QAWindow).__sft
        ?.currentScene()
        .active.includes("GalaxySetupScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.clickIfPresent("btn-launch"),
  );
  await page.waitForFunction(
    () =>
      (window as unknown as QAWindow).__sft
        ?.currentScene()
        .active.includes("GameHUDScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );
}

test("adviser body tap skips the typewriter without calling the private method", async ({
  page,
}) => {
  await openHud(page);

  await page.evaluate((text) => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as {
      time: { paused: boolean };
      adviserPanel: {
        showSingle(text: string, tone: string): void;
        openDrawer(): void;
        setSize(w: number, h: number): void;
      };
    };
    // Hold the scene clock so the typewriter cannot finish by itself: only
    // the tap can complete the label.
    hud.time.paused = true;
    hud.adviserPanel.showSingle(text, "alert");
    hud.adviserPanel.openDrawer();
    hud.adviserPanel.setSize(220, 0);
  }, TAUNT);

  const before = await page.evaluate(() => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as {
      adviserPanel: {
        msgLabel: { text: string };
        fullText: string;
      };
    };
    return {
      text: hud.adviserPanel.msgLabel.text,
      fullText: hud.adviserPanel.fullText,
    };
  });
  expect(before.fullText).toBe(TAUNT);

  // A real finger tap at the centre of the panel body's hit zone.
  const point = await page.evaluate(() => {
    const game = window.__SFT_GAME!;
    const hud = game.scene.getScene("GameHUDScene") as unknown as {
      adviserPanel: {
        hitZone: { getBounds(): { centerX: number; centerY: number } };
      };
    };
    const b = hud.adviserPanel.hitZone.getBounds();
    const canvas = game.canvas.getBoundingClientRect();
    const k = canvas.width / game.scale.gameSize.width;
    return { x: canvas.x + b.centerX * k, y: canvas.y + b.centerY * k };
  });
  const label = () =>
    page.evaluate(() => {
      const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
        "GameHUDScene",
      ) as { adviserPanel: { msgLabel: { text: string } } };
      return hud.adviserPanel.msgLabel.text;
    });
  expect(await label(), "still incomplete just before the tap").not.toBe(TAUNT);
  await page.touchscreen.tap(point.x, point.y);

  await expect.poll(label, { timeout: 10_000 }).toBe(TAUNT);
});
