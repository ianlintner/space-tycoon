import { test, expect, type Page } from "@playwright/test";

/**
 * The windowed game must fill its frame without distortion. The game boots at
 * the window's aspect ratio and is then resized to its container, which is
 * wider (toolbar above, page margins beside it). Before the fix the canvas
 * kept the boot ratio: a 1366x768 window drew the 1438x720 game at 1201x675,
 * 11% too narrow, with an unused bar on each side.
 */
test.use({ video: "off" });

const WINDOWS = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
  { width: 1366, height: 1024 },
  { width: 390, height: 664 },
  { width: 750, height: 342 },
  // Windows where a virtual-size clamp binds: they used to letterbox because
  // the clamp changed the virtual aspect ratio but kept the base height.
  { width: 568, height: 320 },
  { width: 1024, height: 900 },
  { width: 1800, height: 430 },
];

interface Fit {
  scaleX: number;
  scaleY: number;
  unusedWidth: number;
  unusedHeight: number;
}

const measure = (page: Page): Promise<Fit | null> =>
  page.evaluate(() => {
    const game = window.__SFT_GAME;
    const frame = document.getElementById("game-container");
    if (!game?.canvas || !frame) return null;
    const canvas = game.canvas.getBoundingClientRect();
    const box = frame.getBoundingClientRect();
    return {
      scaleX: canvas.width / game.scale.gameSize.width,
      scaleY: canvas.height / game.scale.gameSize.height,
      unusedWidth: box.width - canvas.width,
      unusedHeight: box.height - canvas.height,
    };
  });

async function expectUndistorted(page: Page, label: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const fit = await measure(page);
        return fit ? Math.abs(fit.scaleX / fit.scaleY - 1) : 1;
      },
      { message: `${label}: x and y scale must match`, timeout: 15_000 },
    )
    .toBeLessThan(0.01);
}

/** Equal x/y scale is not enough — a letterboxed canvas satisfies it too. The
 * FIT canvas must actually fill its container, including at clamped sizes. */
async function expectFrameFilled(page: Page, label: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const fit = await measure(page);
        return fit ? Math.max(fit.unusedWidth, fit.unusedHeight) : Infinity;
      },
      { message: `${label}: canvas must fill its frame`, timeout: 15_000 },
    )
    .toBeLessThan(8);
}

for (const viewport of WINDOWS) {
  const label = `${viewport.width}x${viewport.height}`;
  test(`game keeps its proportions in a ${label} window`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    await page.goto("/?play=1&debug=1");
    await page.waitForFunction(
      () =>
        window.__sft?.currentScene().active.includes("GalaxySetupScene") ??
        false,
      undefined,
      { timeout: 90_000 },
    );
    await expectUndistorted(page, label);
    await expectFrameFilled(page, label);
  });
}

test("game refills its frame when the window changes shape", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/?play=1&debug=1");
  await page.waitForFunction(
    () =>
      window.__sft?.currentScene().active.includes("GalaxySetupScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );
  await page.setViewportSize({ width: 1100, height: 900 });
  await expectUndistorted(page, "after resize");
  const fit = await measure(page);
  // The virtual size is rounded and clamped, so allow a few pixels of slack.
  expect(fit!.unusedWidth).toBeLessThan(8);
  expect(fit!.unusedHeight).toBeLessThan(8);
});
