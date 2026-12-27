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
      adviserPanel: {
        showSingle(text: string, tone: string): void;
        openDrawer(): void;
        setSize(w: number, h: number): void;
      };
    };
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

  // Emit the same public pointerdown event a real tap on the panel body
  // produces. This is the handler's documented click-to-skip path.
  await page.evaluate(() => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as {
      adviserPanel: { hitZone: { emit(event: "pointerdown"): void } };
    };
    hud.adviserPanel.hitZone.emit("pointerdown");
  });

  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const hud = (
            window as unknown as QAWindow
          ).__SFT_GAME!.scene.getScene("GameHUDScene") as {
            adviserPanel: {
              msgLabel: { text: string };
              fullText: string;
            };
          };
          return hud.adviserPanel.msgLabel.text === hud.adviserPanel.fullText;
        }),
      { timeout: 10_000 },
    )
    .toBe(true);

  const after = await page.evaluate(() => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as {
      adviserPanel: { msgLabel: { text: string } };
    };
    return hud.adviserPanel.msgLabel.text;
  });
  expect(after).toBe(TAUNT);
});
