import { expect, test } from "@playwright/test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SftDriver } from "./fixtures/SftDriver.ts";

/**
 * Named captures for the ST-LOOK epic. Runs in CI as an ordinary e2e shard;
 * locally it writes to ~/lab/artifacts/space-tycoon/st-look-6 so the set can be
 * vision-reviewed before the PR is published.
 */
const ARTIFACT_DIR =
  process.env.SFT_LOOK_ARTIFACT_DIR ??
  (process.env.CI
    ? path.join(process.cwd(), "test-results", "look-captures")
    : path.join(os.homedir(), "lab", "artifacts", "space-tycoon", "st-look-6"));
const SEED = 2026;

type Page = import("@playwright/test").Page;

/**
 * Wait until every visible Phaser Text has stopped changing (typewriter lines,
 * tickers' initial fill), so a capture never freezes a half-typed sentence
 * like "…among 4 compan".
 */
async function waitForTextSettled(page: Page, quietMs = 900) {
  const snapshot = () =>
    page.evaluate(() => {
      const game = (
        window as unknown as {
          __SFT_GAME?: {
            scene: {
              getScenes(active: boolean): {
                children: { list: unknown[] };
              }[];
            };
          };
        }
      ).__SFT_GAME;
      if (!game) return "";
      const out: string[] = [];
      const visit = (o: unknown) => {
        const t = o as {
          type?: string;
          text?: string;
          visible?: boolean;
          list?: unknown[];
        };
        if (t.visible === false) return;
        if (t.type === "Text" && t.text) out.push(t.text);
        if (t.list) t.list.forEach(visit);
      };
      for (const s of game.scene.getScenes(true))
        s.children.list.forEach(visit);
      return out.join("\u0000");
    });
  let last = await snapshot();
  let stableSince = Date.now();
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(150);
    const now = await snapshot();
    if (now !== last) {
      last = now;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= quietMs) {
      return;
    }
  }
}

async function capture(page: Page, name: string) {
  await waitForTextSettled(page);
  const file = path.join(ARTIFACT_DIR, `${name}.png`);
  await page.screenshot({ path: file });
  console.log(`capture ${name} → ${file}`);
}

async function openScene(page: Page, sft: SftDriver, key: string) {
  await sft.actions.openScene(key);
  await page.waitForFunction(
    (sceneKey) =>
      (window.__sft?.currentScene().active ?? []).includes(sceneKey as string),
    key,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(600);
}

async function dismissModals(page: Page, sft: SftDriver) {
  for (let i = 0; i < 4; i++) {
    const stack = await page.evaluate(
      () => window.__sft?.currentScene().modalStack ?? [],
    );
    if (stack.length === 0) break;
    await sft.actions.closeModal();
    await page.waitForTimeout(300);
  }
}

test.describe("ST-LOOK epic capture set", () => {
  test.beforeAll(() => {
    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  });

  test("1280x720: menu, setup, HUD, routes, tech tree, turn report, results", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const sft = new SftDriver(page);
    await page.goto("/?debug=1");
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForFunction(
      () =>
        (window.__sft?.currentScene().active ?? []).includes("MainMenuScene"),
      undefined,
      { timeout: 30_000 },
    );
    await sft.seed(SEED);
    await sft.ready();
    await page.waitForTimeout(700);
    await capture(page, "menu-1280");

    await openScene(page, sft, "GalaxySetupScene");
    await capture(page, "setup-1280");

    await sft.actions.newGame(SEED);
    await page.waitForTimeout(700);
    await sft.clickIfPresent("btn-launch");
    await page.waitForTimeout(900);
    await dismissModals(page, sft);
    await capture(page, "hud-1280");

    await openScene(page, sft, "RoutesScene");
    await capture(page, "routes-1280");

    await openScene(page, sft, "TechTreeScene");
    await capture(page, "techtree-1280");

    // Play one turn so TurnReportScene has a result to render.
    await sft.actions.endTurn();
    await page.waitForTimeout(1800);
    await dismissModals(page, sft);
    await openScene(page, sft, "TurnReportScene");
    await capture(page, "turn-report-1280");

    await sft.actions.forceGameOver("completed", { keepAdviserSecret: true });
    await page.waitForTimeout(1100);
    await capture(page, "results-1280");
  });

  test("phone: portrait prompt and landscape game", async ({ page }) => {
    test.setTimeout(120_000);
    const sft = new SftDriver(page);
    await page.goto("/?debug=1");
    await sft.ready();
    await page.waitForFunction(
      () =>
        (window.__sft?.currentScene().active ?? []).includes("MainMenuScene"),
      undefined,
      { timeout: 30_000 },
    );
    await sft.readyWithWidgets();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(800);
    await expect(page.locator("[data-phone-prompt]")).toBeVisible();
    await capture(page, "phone-portrait-390x844");

    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(900);
    const box = await page.locator("#game-container canvas").boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(390 * 0.9);
    await capture(page, "phone-landscape-844x390");
  });
});
