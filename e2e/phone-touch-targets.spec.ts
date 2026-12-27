import { test, expect, type Page } from "@playwright/test";
import { SftDriver } from "./fixtures/SftDriver.ts";

/**
 * Phone-landscape touch targets, measured the way a finger sees them: widget
 * bounds multiplied by the Phaser FIT scale. A 44 CSS px target is the
 * minimum for the controls needed in the first four quarters.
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

/** Visible widget hit-zone boxes in CSS pixels, keyed by testId. */
const widgetBoxes = (page: Page): Promise<Record<string, Box>> =>
  page.evaluate(() => {
    const game = window.__SFT_GAME!;
    const canvas = game.canvas.getBoundingClientRect();
    const kx = canvas.width / game.scale.gameSize.width;
    const ky = canvas.height / game.scale.gameSize.height;
    const boxes: Record<string, Box> = {};
    for (const w of window.__sft!.list()) {
      if (!w.visible || !w.bounds) continue;
      boxes[w.testId] = {
        x: canvas.x + w.bounds.x * kx,
        y: canvas.y + w.bounds.y * ky,
        width: w.bounds.width * kx,
        height: w.bounds.height * ky,
      };
    }
    return boxes;
  });

/** Assert that each named, visible control has a finger-sized hit zone. */
function expectTargets(
  boxes: Record<string, Box>,
  ids: string[],
  stage: string,
) {
  for (const id of ids) {
    const b = boxes[id];
    expect(b, `${stage}: ${id} is visible`).toBeDefined();
    expect
      .soft(b!.height, `${stage}: ${id} hit height`)
      .toBeGreaterThanOrEqual(44);
    expect
      .soft(b!.width, `${stage}: ${id} hit width`)
      .toBeGreaterThanOrEqual(44);
  }
}

/** In-page wait for a widget to exist and be actionable. */
const waitWidget = (page: Page, id: string, timeout = 60_000) =>
  page.waitForFunction(
    (testId) =>
      window.__sft?.list().some((w) => w.testId === testId && w.visible) ??
      false,
    id,
    { timeout, polling: 100 },
  );

test("finger-sized controls across setup, first route and two quarters", async ({
  page,
}) => {
  test.setTimeout(480_000);
  // Skip advisor tutorial so the route/first-quarter path is deterministic.
  await page.addInitScript(() => {
    localStorage.setItem("sft-tutorial-disabled", "1");
  });
  await page.goto("/?play=1&debug=1");
  const sft = new SftDriver(page);
  await sft.ready();
  await page.waitForFunction(
    () =>
      window.__sft?.currentScene().active.includes("GalaxySetupScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );
  await waitWidget(page, "btn-launch", 90_000);

  expectTargets(await widgetBoxes(page), ["btn-launch"], "setup");

  const checkBox = await page.evaluate(() => {
    const game = window.__SFT_GAME!;
    const canvas = game.canvas.getBoundingClientRect();
    const kx = canvas.width / game.scale.gameSize.width;
    const ky = canvas.height / game.scale.gameSize.height;
    const scene = game.scene.getScene("GalaxySetupScene");
    const zone = (
      scene as unknown as {
        tutorialCheckBox?: {
          input?: { hitArea: { width: number; height: number } };
        };
      }
    ).tutorialCheckBox;
    const hitArea = zone?.input?.hitArea;
    return hitArea
      ? { width: hitArea.width * kx, height: hitArea.height * ky }
      : null;
  });
  expect(checkBox, "tutorial skip exposes a hit area").not.toBeNull();
  expect(checkBox!.height).toBeGreaterThanOrEqual(44);
  expect(checkBox!.width).toBeGreaterThanOrEqual(44);

  await sft.click("btn-launch");
  await page.waitForFunction(
    () => window.__sft?.currentScene().active.includes("GameHUDScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );
  await waitWidget(page, "btn-end-turn", 90_000);
  expectTargets(await widgetBoxes(page), ["btn-end-turn"], "HUD quarter 1");

  // Route finder: jump directly to the scene (same widget tree as the nav tab)
  // so the measurements cover its tables, filters and primary action.
  await page.evaluate(() => window.__sft!.goToScene("RoutesScene"));
  await waitWidget(page, "btn-create-route-enter", 90_000);
  const finder = await page.evaluate(() => {
    const game = window.__SFT_GAME!;
    const canvas = game.canvas.getBoundingClientRect();
    const kx = canvas.width / game.scale.gameSize.width;
    const ky = canvas.height / game.scale.gameSize.height;
    const scene = game.scene.getScene("RoutesScene") as unknown as {
      routeTable?: { rowHeight?: number };
      finderTable?: { rowHeight?: number };
    };
    return {
      routeRow: (scene.routeTable?.rowHeight ?? 0) * ky,
      finderRow: (scene.finderTable?.rowHeight ?? 0) * ky,
    };
  });
  expect
    .soft(finder.routeRow, "route rows are finger-sized")
    .toBeGreaterThanOrEqual(44);
  expect
    .soft(finder.finderRow, "finder rows are finger-sized")
    .toBeGreaterThanOrEqual(44);
  expectTargets(
    await widgetBoxes(page),
    ["btn-create-route-enter"],
    "route finder",
  );

  await expect
    .poll(async () => sft.actions.selectFirstFinderRow(), { timeout: 30_000 })
    .toBe(true);
  await sft.click("btn-create-route-enter");
  await page.waitForFunction(
    () =>
      (window.__sft?.state() as { activeRoutes?: unknown[] })?.activeRoutes
        ?.length === 1,
    undefined,
    { timeout: 60_000 },
  );

  // The finder confirms the new lane with a modal; dismiss it before going
  // back to the HUD.
  await waitWidget(page, "modal-ok", 60_000);
  await sft.click("modal-ok");
  await page.evaluate(() => window.__sft!.goToScene("GameHUDScene"));

  // Play two quarters, re-measuring the core controls each planning phase.
  for (const q of [1, 2]) {
    await page.waitForFunction(
      () => (window.__sft?.state() as { phase?: string })?.phase === "planning",
      undefined,
      { timeout: 120_000, polling: 200 },
    );
    await waitWidget(page, "btn-end-turn", 60_000);
    expectTargets(
      await widgetBoxes(page),
      ["btn-end-turn"],
      `HUD quarter ${q}`,
    );
    await sft.click("btn-end-turn");
    await page.waitForFunction(
      (quarter) =>
        (window.__sft?.state() as { turn?: number })?.turn === quarter + 1,
      q,
      { timeout: 120_000 },
    );
  }
});
