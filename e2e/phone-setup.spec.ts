import { test, expect, type Page } from "@playwright/test";
import { SftDriver } from "./fixtures/SftDriver.ts";

/**
 * Phone landscape is the orientation the game asks phone players to use. The
 * setup screen used to draw its starting-system cards over the Launch button,
 * so the tap picked a system instead and the game could not be started.
 */
test.use({
  video: "off",
  viewport: { width: 750, height: 342 },
  hasTouch: true,
  isMobile: true,
});

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Launch button hit zone in CSS pixels. */
const launchBox = (page: Page): Promise<Box> =>
  page.evaluate(() => {
    const game = window.__SFT_GAME!;
    const canvas = game.canvas.getBoundingClientRect();
    const kx = canvas.width / game.scale.gameSize.width;
    const ky = canvas.height / game.scale.gameSize.height;
    const b = window
      .__sft!.list()
      .find((w) => w.testId === "btn-launch")!.bounds!;
    return {
      x: canvas.x + b.x * kx,
      y: canvas.y + b.y * ky,
      width: b.width * kx,
      height: b.height * ky,
    };
  });

test("phone landscape: a tap anywhere on Launch starts the game", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/?play=1&debug=1");
  const sft = new SftDriver(page);
  await page.waitForFunction(
    () =>
      window.__sft?.currentScene().active.includes("GalaxySetupScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );
  await page.waitForTimeout(500);

  const box = await launchBox(page);
  expect
    .soft(box.height, "Launch is a 44 px target")
    .toBeGreaterThanOrEqual(44);
  expect
    .soft(box.y + box.height, "Launch is on screen")
    .toBeLessThanOrEqual(342);
  const overflows = (await sft.textOverflows()).filter(
    (o) => o.ownerKind === "viewport",
  );
  expect.soft(overflows, "no setup text leaves the screen").toEqual([]);

  const shortened = await page.evaluate(() =>
    window
      .__SFT_GAME!.scene.getScene("GalaxySetupScene")
      .children.list.map((o) => (o as { text?: unknown }).text)
      .filter((t): t is string => typeof t === "string" && t.includes("…")),
  );
  expect.soft(shortened, "no setup text is cut short").toEqual([]);

  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(async () => (await sft.currentScene()).active, {
      message: "the tap on Launch must start the game",
      timeout: 30_000,
    })
    .toContain("GameHUDScene");
});
