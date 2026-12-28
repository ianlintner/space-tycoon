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

test("phone landscape: a tap at the Launch centre starts the game", async ({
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

const sceneHitZone = (page: Page): Promise<Box | null> =>
  page.evaluate(() => {
    const game = window.__SFT_GAME!;
    const canvas = game.canvas.getBoundingClientRect();
    const kx = canvas.width / game.scale.gameSize.width;
    const ky = canvas.height / game.scale.gameSize.height;
    const scene = game.scene.getScene("GalaxySetupScene");
    // Button is a Container: `hitZone` lives on the object. Find the zone
    // centred on the registered Launch widget; its padded height changes with
    // the viewport, so matching fixed dimensions is brittle.
    const launch = window.__sft!.list().find((w) => w.testId === "btn-launch")!;
    const launchCx = launch.bounds!.x + launch.bounds!.width / 2;
    const launchCy = launch.bounds!.y + launch.bounds!.height / 2;
    const zone = scene.children.list
      .filter((o: { type?: string }) => o.type === "Zone")
      .sort(
        (a: { x: number; y: number }, b: { x: number; y: number }) =>
          Math.hypot(a.x - launchCx, a.y - launchCy) -
          Math.hypot(b.x - launchCx, b.y - launchCy),
      )[0] as
      | { x: number; y: number; displayWidth: number; displayHeight: number }
      | undefined;
    if (!zone) return null;
    const halfW = (zone.displayWidth || 240) / 2;
    const halfH = (zone.displayHeight || 76) / 2;
    return {
      x: canvas.x + (zone.x - halfW) * kx,
      y: canvas.y + (zone.y - halfH) * ky,
      width: halfW * 2 * kx,
      height: halfH * 2 * ky,
    };
  });

test("a tap at an inset Launch corner still starts the game at 568x320", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto("/?play=1&debug=1");
  await page.waitForFunction(
    () =>
      window.__sft?.currentScene().active.includes("GalaxySetupScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );

  const hit = await sceneHitZone(page);
  expect(hit, "Launch exposes a padded hit zone").not.toBeNull();
  expect(
    hit!.height,
    "the padded hit zone is at least 44 CSS px tall",
  ).toBeGreaterThanOrEqual(44);
  expect(
    hit!.y + hit!.height,
    "the padded hit zone is on screen",
  ).toBeLessThanOrEqual(320);

  await page.touchscreen.tap(hit!.x + 5, hit!.y + 5);
  await expect
    .poll(async () => (await new SftDriver(page).currentScene()).active, {
      message: "an inset-corner tap on Launch must start the game",
      timeout: 30_000,
    })
    .toContain("GameHUDScene");
});

/** Goal text must end above the Shape label/dropdown, and preset captions
 * must not be cut short, in every compact layout — not just 750x342. */
interface TextRect {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const setupTexts = (page: Page): Promise<TextRect[]> =>
  page.evaluate(() => {
    const scene = window.__SFT_GAME!.scene.getScene("GalaxySetupScene");
    return scene.children.list
      .filter(
        (
          o,
        ): o is {
          text: string;
          x: number;
          y: number;
          displayOriginX: number;
          displayOriginY: number;
          displayWidth: number;
          displayHeight: number;
        } => typeof (o as { text?: unknown }).text === "string",
      )
      .map((o) => ({
        text: o.text,
        x: o.x - o.displayOriginX * o.displayWidth,
        y: o.y - o.displayOriginY * o.displayHeight,
        width: o.displayWidth,
        height: o.displayHeight,
      }));
  });

for (const viewport of [
  { width: 750, height: 342 },
  { width: 844, height: 390 },
  { width: 568, height: 320 },
]) {
  test(`compact setup text does not overlap or truncate at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(viewport);
    await page.goto("/?play=1&debug=1");
    await page.waitForFunction(
      () =>
        window.__sft?.currentScene().active.includes("GalaxySetupScene") ??
        false,
      undefined,
      { timeout: 90_000 },
    );

    for (const preset of ["SPRINT", "QUICK", "STANDARD", "EPIC"]) {
      await page.evaluate((label) => {
        const scene = window.__SFT_GAME!.scene.getScene("GalaxySetupScene");
        const btn = scene.children.list.find(
          (o: { text?: string }) => o.text === label,
        );
        btn?.emit("pointerup");
      }, preset);
      const texts = await setupTexts(page);
      const goal = texts.find((t) => t.text.startsWith("Goal:"));
      const shape = texts.find((t) => t.text === "Shape:");
      expect(goal, "goal line exists").toBeDefined();
      expect(shape, "Shape label exists").toBeDefined();
      expect(
        goal!.y + goal!.height,
        `${preset}: goal text must end above the Shape row`,
      ).toBeLessThanOrEqual(shape!.y);
      expect(
        texts.filter((t) => t.text.includes("…")).map((t) => t.text),
        `${preset}: no truncated setup text`,
      ).toEqual([]);
      const captions = texts
        .filter((t) => /^(\d+( quarters| qtrs|q)|10q · ~10m)$/.test(t.text))
        .sort((a, b) => a.x - b.x);
      expect(captions.length, "one caption per length preset").toBe(4);
      for (let i = 1; i < captions.length; i++) {
        expect(
          captions[i - 1].x + captions[i - 1].width,
          `${preset}: "${captions[i - 1].text}" overlaps "${captions[i].text}"`,
        ).toBeLessThanOrEqual(captions[i].x);
      }
    }
  });
}
