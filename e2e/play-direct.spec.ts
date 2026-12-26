import { test, expect } from "@playwright/test";
import { SftDriver } from "./fixtures/SftDriver.ts";

/**
 * `?play=1` (and embedded frames) must land on the game: the Play shell has
 * no product page, and the MainMenuScene boots straight into
 * GalaxySetupScene instead of waiting for a second click. The header Play
 * button on the information page dispatches the same `sft:play-now` event.
 *
 * Returning players must never lose Continue to the direct start: a seeded
 * save keeps the menu on screen on every launch. Leaving a game (Game Over →
 * Main Menu, Sandbox → Back to Menu) must always show the real menu — the
 * direct-start latch is boot-only and consumed once.
 */

type QaWindow = {
  __sft?: {
    currentScene(): { active: string[] };
    list(): Array<{ testId: string; visible: boolean; enabled: boolean }>;
  };
};

const activeScenes = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () => (window as unknown as QaWindow).__sft?.currentScene().active ?? [],
  );

const waitForScene = async (
  page: import("@playwright/test").Page,
  scene: string,
  timeout = 90_000,
) => {
  await page.waitForFunction(
    (name) =>
      (window as unknown as QaWindow).__sft
        ?.currentScene()
        .active.includes(name) ?? false,
    scene,
    { timeout, polling: 100 },
  );
};

const waitForMenuButton = async (page: import("@playwright/test").Page) => {
  await waitForScene(page, "MainMenuScene", 90_000);
  // Let create() finish registering widgets (the buttons appear in the QA
  // registry before the scene is done painting).
  await page.waitForFunction(
    () =>
      (window as unknown as QaWindow).__sft
        ?.list()
        .some((w) => w.testId === "btn-continue") ?? false,
    undefined,
    { timeout: 30_000, polling: 100 },
  );
};

const continueButton = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () =>
      (window as unknown as QaWindow).__sft
        ?.list()
        .find((w) => w.testId === "btn-continue") ?? null,
  );

/**
 * Seed a resumable autosave before a `?play=1` boot. Saves live in IndexedDB
 * (`sft-saves` / `kv`), mirrored into memory by initSaveStorage(); pre-existing
 * `sft_*` localStorage keys are migrated into IDB at boot, so the legacy slot
 * is a durable seed that survives the navigation.
 */
async function seedAutosaveViaLocalStorage(
  page: import("@playwright/test").Page,
) {
  await page.evaluate(() => {
    const state = { turn: 4, gameOver: false, companyName: "Seeded Co." };
    // Envelope version must match SAVE_VERSION (12) — readSaveMeta rejects
    // anything else and the slot would look empty.
    localStorage.setItem(
      "sft_autosave",
      JSON.stringify({ version: 12, timestamp: Date.now(), turn: 4, state }),
    );
  });
}

test.describe("play-direct shell", () => {
  test("?play=1 with no save skips the product page and lands on GalaxySetupScene", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto("/?play=1&debug=1");
    const sft = new SftDriver(page);
    await sft.ready(60_000);

    // No information page in the DOM: no manual, no hero copy, no nav.
    await expect(page.locator("#manual")).toHaveCount(0);
    await expect(page.locator(".site-header")).toHaveCount(0);
    await expect(page.locator("[data-play-now]").first()).toBeVisible();

    // Boot defers ~2.5 s for the progress bar, then the menu's create()
    // consumes the direct-start latch.
    await waitForScene(page, "GalaxySetupScene");
    const active = await activeScenes(page);
    expect(active).toContain("GalaxySetupScene");
    expect(active).not.toContain("MainMenuScene");
  });

  test("?play=1 with an existing save keeps the menu (Continue enabled)", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // Warm the origin, seed the save slot, then boot the play shell.
    await page.goto("/?debug=1");
    await waitForMenuButton(page).catch(() => undefined);
    await seedAutosaveViaLocalStorage(page);

    await page.goto("/?play=1&debug=1");
    await waitForMenuButton(page);

    const button = await continueButton(page);
    expect(button, "menu still offers Continue").not.toBeNull();
    expect(button?.enabled, "seeded save → Continue enabled").toBe(true);
    const active = await activeScenes(page);
    expect(active).toContain("MainMenuScene");
    expect(active).not.toContain("GalaxySetupScene");
  });

  test("the information page Play button starts the game via sft:play-now", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto("/?debug=1");
    const sft = new SftDriver(page);
    await sft.ready(60_000);
    await waitForMenuButton(page);

    // The hero CTA is a real button that dispatches the same event as the
    // frame-header Play control.
    const hero = page.locator(".hero-play[data-play-now]");
    await expect(hero).toHaveCount(1);
    await hero.click();

    await waitForScene(page, "GalaxySetupScene", 30_000);
  });

  test("returning to the menu after a hero-PLAY start shows the menu again", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.goto("/?debug=1");
    const sft = new SftDriver(page);
    await sft.ready(60_000);
    await waitForMenuButton(page);

    await page.locator(".hero-play[data-play-now]").click();
    await waitForScene(page, "GalaxySetupScene", 30_000);

    // A later return to the menu (what GameOverScene / SandboxSetupScene do)
    // must show the real menu, not re-enter setup: the Play latch was
    // consumed by the start it caused.
    await page.evaluate(() => {
      (
        window as unknown as { __sft?: { goToScene(k: string): void } }
      ).__sft?.goToScene("MainMenuScene");
    });
    await waitForMenuButton(page);
    const active = await activeScenes(page);
    expect(active).toContain("MainMenuScene");
    expect(active).not.toContain("GalaxySetupScene");
  });

  test("no soundtrack MP3 or dialogue SFX is fetched before the first gesture; music starts after", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const audioRequests: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      if (/\.(mp3|ogg)(\?|$)/i.test(url)) audioRequests.push(url);
    });

    await page.goto("/?play=1&debug=1");
    const sft = new SftDriver(page);
    await sft.ready(60_000);
    await waitForScene(page, "GalaxySetupScene");
    // Give the page time to make any eager request it might have been making.
    await page.waitForTimeout(3_000);
    expect(
      audioRequests,
      "no audio file may be requested before the first user gesture",
    ).toEqual([]);

    // A real pointer gesture is required for the AudioContext autoplay
    // unlock; the first one starts the external BGM track.
    await page.mouse.click(10, 10);
    await page.waitForTimeout(2_000);
    expect(audioRequests.length).toBeGreaterThanOrEqual(1);
    expect(audioRequests.filter((u) => /\.mp3(\?|$)/i.test(u)).length).toBe(1);
  });
});
