import { test, expect, type Page } from "@playwright/test";
import { SftDriver } from "./fixtures/SftDriver.ts";

/**
 * Phone-landscape touch targets, measured the way a finger sees them: widget
 * bounds multiplied by the Phaser FIT scale. A 44 CSS px target is the
 * minimum for the controls needed in the first four quarters.
 */
test.use({
  video: "off",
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
  // Set the viewport here rather than in test.use: some Playwright configs
  // disallow a project-level `viewport` override, and this measurement is only
  // meaningful at the exact phone-landscape size from the card.
  await page.setViewportSize({ width: 750, height: 342 });
  // Skip the advisor tutorial through the enlarged checkbox itself.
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
      ? {
          width: hitArea.width * kx,
          height: hitArea.height * ky,
          // Tap near the right edge of the padded hit zone, well outside the
          // visible 16x16 box, to prove the enlarged area is really tappable.
          edgeX: canvas.x + (zone.x + hitArea.width / 2 - 2) * kx,
          edgeY: canvas.y + zone.y * ky,
        }
      : null;
  });
  expect(checkBox, "tutorial skip exposes a hit area").not.toBeNull();
  expect(checkBox!.height).toBeGreaterThanOrEqual(44);
  expect(checkBox!.width).toBeGreaterThanOrEqual(44);
  const markText = () =>
    page.evaluate(() => {
      const scene = window.__SFT_GAME!.scene.getScene("GalaxySetupScene");
      return (scene as unknown as { tutorialCheckMark?: { text: string } })
        .tutorialCheckMark?.text;
    });
  const initialMark = await markText();
  await page.touchscreen.tap(checkBox!.edgeX, checkBox!.edgeY);
  await expect.poll(markText, { timeout: 5_000 }).not.toBe(initialMark);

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
  await page.waitForFunction(() => {
    const s = window.__SFT_GAME!.scene.getScene("RoutesScene") as unknown as {
      finderTable?: { getFirstRowBounds(): { h: number } | null };
    };
    return !!s.finderTable?.getFirstRowBounds();
  });
  const finder = await page.evaluate(() => {
    const game = window.__SFT_GAME!;
    const canvas = game.canvas.getBoundingClientRect();
    const kx = canvas.width / game.scale.gameSize.width;
    const ky = canvas.height / game.scale.gameSize.height;
    const scene = game.scene.getScene("RoutesScene") as unknown as {
      routeTable?: {
        getRowHeight(i: number): number;
        getFirstRowBounds(): { h: number } | null;
      };
      finderTable?: {
        getRowHeight(i: number): number;
        getFirstRowBounds(): { h: number } | null;
      };
    };
    const scale = (table: { getRowHeight(i: number): number } | undefined) =>
      ky * (table?.getRowHeight(0) ?? 0);
    return {
      routeRow: scale(scene.routeTable),
      finderRow: scale(scene.finderTable),
      routeBounds: (scene.routeTable?.getFirstRowBounds()?.h ?? 0) * ky,
      finderBounds: (scene.finderTable?.getFirstRowBounds()?.h ?? 0) * ky,
    };
  });
  expect
    .soft(finder.routeRow, "route rows are finger-sized")
    .toBeGreaterThanOrEqual(44);
  expect
    .soft(finder.finderRow, "finder rows are finger-sized")
    .toBeGreaterThanOrEqual(44);
  expect
    .soft(finder.finderBounds, "finder row art is finger-sized")
    .toBeGreaterThanOrEqual(44);
  expectTargets(
    await widgetBoxes(page),
    ["btn-create-route-enter"],
    "route finder",
  );

  // The enlarged phone hit zones must not swallow a neighbouring filter.
  // Filter dropdowns share one horizontal row; compare their real Phaser hit
  // rectangles in game units.
  const overlaps = await page.evaluate(() => {
    type Node = {
      type?: string;
      x: number;
      y: number;
      list?: Node[];
      input?: { hitArea?: { width: number; height: number } };
      getBounds?: () => { x: number; y: number; width: number; height: number };
    };
    const scene = window.__SFT_GAME!.scene.getScene(
      "RoutesScene",
    ) as unknown as { children: { list: Node[] } };
    const all: Node[] = [];
    const walk = (nodes: Node[]) => {
      for (const n of nodes) {
        all.push(n);
        if (n.list) walk(n.list);
      }
    };
    walk(scene.children.list);
    const boxes = all
      .filter(
        (o) =>
          o.type === "Container" &&
          Array.isArray((o as unknown as { options?: unknown }).options) &&
          o.list?.[0]?.type === "Rectangle" &&
          !!o.list[0].input?.hitArea,
      )
      .map((o) => {
        const bg = o.list![0];
        const hit = bg.input!.hitArea!;
        const visual = bg.getBounds!();
        // Phaser's hit rectangle is centred on the visual background; derive
        // the padding from the objects themselves, never from fixed sizes.
        return {
          x: visual.x - (hit.width - visual.width) / 2,
          y: visual.y - (hit.height - visual.height) / 2,
          w: hit.width,
          h: hit.height,
        };
      });
    const bad: string[] = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        if (
          a.x < b.x + b.w &&
          b.x < a.x + a.w &&
          a.y < b.y + b.h &&
          b.y < a.y + a.h
        ) {
          bad.push(`${i}/${j}`);
        }
      }
    }
    return { count: boxes.length, bad };
  });
  expect(
    overlaps.count,
    "all route filter dropdowns measured",
  ).toBeGreaterThanOrEqual(4);
  expect(overlaps.bad, "filter hit zones do not overlap").toEqual([]);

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
