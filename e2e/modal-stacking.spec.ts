import { test, expect } from "./fixtures/sft.ts";
import type { Page, TestInfo } from "@playwright/test";
import * as path from "node:path";
import type { ModalLayerInfo } from "../src/testing/types.ts";
import {
  assertModalContext,
  hasModalTargeting,
} from "../src/testing/modalContext.ts";

/**
 * Reproduce-first guard for ST-LOOK's modal-stacking audit finding.
 *
 * Every interaction here is a real `page.mouse.click` at the widget's Phaser
 * hit-zone centre. `__sft` is used read-only (list/currentScene/modalStack/
 * state) and never to invoke a widget: the audit driver's `__sft.click`
 * bypassed Phaser's input overlay, which is exactly the artefact under test.
 */

const VIEWPORT = { width: 1280, height: 720 };
const SEED = 20261130;
const CAPTURE_PHASE = process.env.SFT_LOOK_CAPTURE_PHASE ?? "before";

interface WidgetBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface StackInfo {
  active: string[];
  stack: ModalLayerInfo[];
  tutorialStepIndex: number;
  tutorialComplete: boolean;
}

/** Named captures go to the requested artifact dir; otherwise stay in Playwright's output dir. */
function capturePath(testInfo: TestInfo, file: string): string {
  return process.env.SFT_LOOK_ARTIFACT_DIR
    ? path.join(process.env.SFT_LOOK_ARTIFACT_DIR, file)
    : testInfo.outputPath(file);
}

async function stackInfo(page: Page): Promise<StackInfo> {
  return page.evaluate(() => {
    const sft = window.__sft!;
    const scene = sft.currentScene();
    const adviser = sft.state().adviser;
    return {
      active: scene.active,
      stack: sft.modalStack(),
      tutorialStepIndex: adviser?.tutorialStepIndex ?? 0,
      tutorialComplete: Boolean(adviser?.tutorialComplete),
    };
  });
}

/** Fail with the full read-only state if the wrong modal context is visible. */
async function expectSingleValidModal(
  page: Page,
  label: string,
  expectedTargetScene?: string,
): Promise<void> {
  const info = await stackInfo(page);
  expect(
    () => assertModalContext(info.stack, info.active, expectedTargetScene),
    `${label}: active ${JSON.stringify(info.active)}; open modal layers ${JSON.stringify(info.stack)}`,
  ).not.toThrow();
}

/**
 * Modal layers are registered asynchronously (scene start, overlay creation),
 * so poll for the expected target scene instead of sleeping a fixed number of
 * milliseconds. Tutorial dialogues now open synchronously with the pointer
 * action that triggers them; this poll only bridges the registration frame.
 */
async function waitForModalTarget(
  page: Page,
  targetScene: string,
  timeout = 25_000,
): Promise<void> {
  await expect
    .poll(
      async () => hasModalTargeting((await stackInfo(page)).stack, targetScene),
      {
        timeout,
        message: `a modal targeting ${targetScene} should open`,
      },
    )
    .toBe(true);
}

/** Phaser owns the viewport so widget bounds map 1:1 to mouse coordinates. */
async function detachGameContainer(page: Page): Promise<void> {
  await page.evaluate(() => {
    const container = document.getElementById("game-container");
    if (!container) return;
    if (container.dataset.modalStackDetached === "1") return;
    Array.from(document.body.children).forEach((el) => {
      if (el.id !== "game-container" && el !== container.parentElement) {
        (el as HTMLElement).style.display = "none";
      }
    });
    document.body.appendChild(container);
    container.style.cssText =
      "position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 99999 !important; margin: 0 !important; padding: 0 !important; border: 0 !important;";
    document.documentElement.style.cssText = "margin: 0; padding: 0;";
    document.body.style.cssText = "margin: 0; padding: 0; overflow: hidden;";
    container.dataset.modalStackDetached = "1";
  });
  await page.waitForTimeout(300);
}

/**
 * A late tutorial dialogue is exactly the audit finding this guard exists to
 * catch. An instant empty stack is not enough: require it to stay clean (and
 * the tutorial to stay complete) for a short window without using a fixed
 * sleep.
 */
async function expectStableCleanStack(
  page: Page,
  label: string,
  stableMs = 2_500,
): Promise<void> {
  let emptySince: number | null = null;
  await expect
    .poll(
      async () => {
        const info = await stackInfo(page);
        if (!info.tutorialComplete || info.stack.length > 0) {
          emptySince = null;
          return 0;
        }
        const now = Date.now();
        if (emptySince === null) emptySince = now;
        return now - emptySince;
      },
      {
        message: `${label}: tutorial must be complete and the modal stack must stay empty`,
        timeout: 20_000,
        intervals: [100, 250, 500],
      },
    )
    .toBeGreaterThanOrEqual(stableMs);
}

/** Click a real widget at the centre of its `__sft.list()` hit-zone bounds. */
async function pointerClick(
  page: Page,
  testId: string,
  timeout = 60_000,
): Promise<void> {
  await page.waitForFunction(
    (id: string) =>
      window.__sft
        ?.list()
        .some((w) => w.testId === id && w.visible && w.enabled) ?? false,
    testId,
    { timeout },
  );
  const widget = await page.evaluate((id: string) => {
    const found = window.__sft!.list().find((w) => w.testId === id);
    return found
      ? { testId: found.testId, bounds: found.bounds ?? null }
      : null;
  }, testId);
  expect(widget, `widget ${testId} must be present`).not.toBeNull();
  const bounds = widget!.bounds as WidgetBounds | null;
  expect(
    bounds,
    `__sft.list(${testId}) must expose hit-zone bounds for pointer clicks`,
  ).not.toBeNull();
  await page.mouse.click(
    bounds!.x + bounds!.width / 2,
    bounds!.y + bounds!.height / 2,
  );
}

async function waitActive(page: Page, key: string, timeout = 40_000) {
  await page.waitForFunction(
    (sceneKey: string) =>
      window.__sft?.currentScene().active.includes(sceneKey) ?? false,
    key,
    { timeout },
  );
}

/**
 * End Turn opens SimPlaybackScene, whose animation is paced by the Phaser
 * scene clock (tens of seconds of wall time on a loaded CI runner) before it
 * hands off to TurnReportScene. Press the real "Skip" button instead of
 * racing that clock; if playback already finished, TurnReportScene is simply
 * active and nothing needs clicking. Skip hands off to TurnReportScene
 * directly (SimPlaybackScene no longer routes it through the scene clock), so
 * the final wait is on that real hand-off.
 */
async function finishTurnPlayback(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const sft = window.__sft;
      if (!sft) return false;
      if (sft.currentScene().active.includes("TurnReportScene")) return true;
      return sft
        .list()
        .some((w) => w.testId === "btn-skip" && w.visible && w.enabled);
    },
    undefined,
    { timeout: 60_000 },
  );
  if (!(await stackInfo(page)).active.includes("TurnReportScene")) {
    await pointerClick(page, "btn-skip", 10_000).catch(async (err) => {
      // Playback may have completed between the check and the click.
      if (!(await stackInfo(page)).active.includes("TurnReportScene")) {
        throw err;
      }
    });
  }
  await waitActive(page, "TurnReportScene");
}

/**
 * ST-PACE-2 bound, derived from docs/analysis/pace-baseline.md: the baseline
 * showed up to two non-report modals in one turn (dilemma + character
 * message). After the collapse, informational rival messages are deferred to
 * the adviser drawer when a dilemma fired, so the only legitimate pair is the
 * one-time R&D chief intro + a dilemma. Allowed: at most 2 non-report modal
 * layers opened per turn, and never more than one layer on the stack at once.
 */
const MAX_EXTRA_MODALS_PER_TURN = 2;
const DISMISS_ID = /^(btn-continue|modal-ok|btn-accept|btn-ok|btn-choose)/;

/**
 * Leave the open TurnReport (as the nav tab does), then dismiss whatever
 * opens until End Turn is idle again, sampling the stack as we go. Returns
 * the distinct modal layers seen and the deepest stack observed.
 */
async function leaveReportAndDrain(
  page: Page,
): Promise<{ opened: Set<string>; maxDepth: number }> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __SFT_GAME: {
          scene: {
            getScene(k: string): { switchContentScene(s: string): void };
          };
        };
      }
    ).__SFT_GAME.scene
      .getScene("GameHUDScene")
      .switchContentScene("GalaxyMapScene");
  });
  const opened = new Set<string>();
  let maxDepth = 0;
  let idleSince: number | null = null;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const snap = await page.evaluate(() => ({
      stack: window.__sft!.modalStack(),
      active: window.__sft!.currentScene().active,
      widgets: window
        .__sft!.list()
        .filter((w) => w.visible && w.enabled)
        .map((w) => w.testId),
    }));
    maxDepth = Math.max(maxDepth, snap.stack.length);
    for (const l of snap.stack) {
      opened.add(`${l.scene}|${l.key ?? ""}|${l.texts.slice(0, 2).join("/")}`);
    }
    const idle =
      snap.stack.length === 0 &&
      snap.widgets.includes("btn-end-turn") &&
      !snap.active.includes("TurnReportScene");
    if (idle) {
      idleSince ??= Date.now();
      if (Date.now() - idleSince > 1_500) return { opened, maxDepth };
    } else {
      idleSince = null;
      const id = snap.widgets.find((w) => w && DISMISS_ID.test(w));
      if (id && snap.stack.length > 0) await pointerClick(page, id, 10_000);
    }
    await page.waitForTimeout(100);
  }
  throw new Error("timed out draining post-report modals");
}

test.describe("Modal stacking — real pointer input", () => {
  // Tutorial dialogs now open synchronously with the pointer action that
  // triggers them. They used to be gated by Phaser scene-clock delays, which
  // stretch to tens of wall-clock seconds when the CI page is out of focus.
  test.setTimeout(180_000);

  test("tutorial flows into turn 1 with one context-correct modal at a time", async ({
    page,
    sft,
  }, testInfo: TestInfo) => {
    await page.setViewportSize(VIEWPORT);
    await sft.ready();
    await sft.seed(SEED);
    await page.waitForFunction(
      () => window.__sft?.currentScene().active.includes("MainMenuScene"),
      undefined,
      // Boot is asset-bound; under a throttled CPU it can exceed 30s.
      { timeout: 90_000 },
    );
    await detachGameContainer(page);

    await pointerClick(page, "btn-new-game");
    await pointerClick(page, "btn-standard");
    await pointerClick(page, "btn-launch");
    await waitActive(page, "GameHUDScene", 40_000);
    // The tutorial dialogue is wired up asynchronously after scene creation.
    await waitForModalTarget(page, "GameHUDScene");
    await expectSingleValidModal(page, "after launch", "GameHUDScene");

    // Rex's intro choice navigates to Routes itself; the follow-up Rex
    // dialogue appears in the HUD layer a moment later.
    // Skip the typewriter with a real pointer click on the dialogue text;
    // waiting for its game-clock timer is what made this guard flaky in CI.
    await pointerClick(page, "dialogue-skip");
    await pointerClick(page, "btn-let-s-go");
    await waitActive(page, "RoutesScene");
    await waitForModalTarget(page, "RoutesScene");
    await expectSingleValidModal(page, "routes tutorial", "RoutesScene");
    await page.screenshot({
      path: capturePath(
        testInfo,
        `st-look-4-routes-tutorial-1280-${CAPTURE_PHASE}.png`,
      ),
    });

    // The player accepts the suggested route through the real button; the
    // closing "End Turn" tutorial dialogue must be the only modal on screen.
    await pointerClick(page, "dialogue-skip");
    await pointerClick(page, "btn-do-it-for-me");
    await waitForModalTarget(page, "GameHUDScene");
    await expectSingleValidModal(page, "route created", "GameHUDScene");
    await pointerClick(page, "dialogue-skip");
    await pointerClick(page, "btn-continue");
    await expectStableCleanStack(page, "tutorial completed");
    await expectSingleValidModal(page, "tutorial completed");

    await pointerClick(page, "btn-end-turn");
    await finishTurnPlayback(page);
    await expectStableCleanStack(page, "turn report");
    await expectSingleValidModal(page, "turn report");
    await page.screenshot({
      path: capturePath(
        testInfo,
        `st-look-4-turn-report-1280-${CAPTURE_PHASE}.png`,
      ),
    });

    const finalInfo = await stackInfo(page);
    expect(finalInfo.tutorialComplete).toBe(true);
    expect(finalInfo.stack).toEqual([]);

    // Interruption-density guard (ST-PACE-2): first 3 Quick-length turns.
    for (let turn = 1; turn <= 3; turn++) {
      const { opened, maxDepth } = await leaveReportAndDrain(page);
      expect(
        maxDepth,
        `turn ${turn}: at most one blocking modal at a time`,
      ).toBeLessThanOrEqual(1);
      expect(
        opened.size,
        `turn ${turn}: non-report modals opened ${JSON.stringify([...opened])}`,
      ).toBeLessThanOrEqual(MAX_EXTRA_MODALS_PER_TURN);
      if (turn === 3) break;
      await pointerClick(page, "btn-end-turn");
      await finishTurnPlayback(page);
    }
  });
});
