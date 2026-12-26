import { test, expect } from "@playwright/test";
import { SftDriver } from "./fixtures/SftDriver.ts";

/**
 * `?play=1` (and embedded frames) must land on the game: the Play shell has
 * no product page, and the MainMenuScene boots straight into
 * GalaxySetupScene instead of waiting for a second click. The header Play
 * button on the information page dispatches the same `sft:play-now` event.
 */
test.describe("play-direct shell", () => {
  test("?play=1 skips the product page and lands on GalaxySetupScene", async ({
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
    // consumes the direct-start flag.
    await page.waitForFunction(
      () =>
        window.__sft?.currentScene().active.includes("GalaxySetupScene") ??
        false,
      undefined,
      { timeout: 90_000 },
    );
    const active = await page.evaluate(
      () => window.__sft?.currentScene().active ?? [],
    );
    expect(active).toContain("GalaxySetupScene");
    expect(active).not.toContain("MainMenuScene");
  });

  test("the information page Play button starts the game via sft:play-now", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto("/?debug=1");
    const sft = new SftDriver(page);
    await sft.ready(60_000);
    await page.waitForFunction(
      () => window.__sft?.currentScene().active.includes("MainMenuScene"),
      undefined,
      { timeout: 60_000 },
    );

    // The hero CTA is a real button that dispatches the same event as the
    // frame-header Play control.
    const hero = page.locator(".hero-play[data-play-now]");
    await expect(hero).toHaveCount(1);
    await hero.click();

    await page.waitForFunction(
      () =>
        window.__sft?.currentScene().active.includes("GalaxySetupScene") ??
        false,
      undefined,
      { timeout: 30_000 },
    );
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
    await page.waitForFunction(
      () =>
        window.__sft?.currentScene().active.includes("GalaxySetupScene") ??
        false,
      undefined,
      { timeout: 90_000 },
    );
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
