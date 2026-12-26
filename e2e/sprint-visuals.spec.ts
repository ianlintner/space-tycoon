import { test, expect } from "./fixtures/sft.ts";
import * as fs from "node:fs";
import * as path from "node:path";

test.use({ video: "off" });

type QAWindow = {
  __sft?: {
    state<T>(): T;
    actions: {
      newGame(seed?: number): Promise<void>;
      endTurn(): { ok: boolean } | null;
      closeModal(): void;
    };
    click(id: string): unknown;
    clickIfPresent(id: string): unknown;
    list(): Array<{
      testId: string;
      label: string;
      visible: boolean;
      enabled: boolean;
    }>;
    currentScene(): { active: string[] };
    modalStack(): unknown[];
  };
};

const MODALS = [
  "btn-skip-intro",
  "btn-let-s-go",
  "btn-i-ll-pick-one",
  "btn-do-it-for-me",
  "btn-continue",
  "btn-skip",
  "btn-choose",
  "modal-dialogue-close",
  "modal-dialogue-ok",
  "dialogue-skip",
  "modal-turn-report-ok",
  "modal-end-turn-confirm-ok",
];

const screenshotDir = path.resolve("test-results/st-sprint");

test("Ticket 1: visible rivals + readable race report at turn 5", async ({
  page,
  sft,
}) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  fs.mkdirSync(screenshotDir, { recursive: true });

  const active = () =>
    page.evaluate(
      () => (window as unknown as QAWindow).__sft?.currentScene().active ?? [],
    );
  const state = () =>
    page.evaluate(() =>
      (window as unknown as QAWindow).__sft?.state<{ turn: number }>(),
    );
  const dismissDialogue = async () => {
    for (const id of MODALS) {
      await page.evaluate((testId) => {
        const sft = (window as unknown as QAWindow).__sft;
        const w = sft?.list().find((e) => e.testId === testId);
        if (w?.visible && w.enabled) sft?.clickIfPresent(testId);
      }, id);
      // Typewriter-gated choices appear a frame later; give each candidate a
      // short window to register before moving on.
      await page.waitForTimeout(150);
    }
    // ESC closes any remaining non-required modal (adviser drawer, news card).
    await page.evaluate(() =>
      (window as unknown as QAWindow).__sft?.actions.closeModal(),
    );
    await page.waitForTimeout(300);
  };
  const waitNoModal = () =>
    page.waitForFunction(
      () =>
        ((window as unknown as QAWindow).__sft?.modalStack().length ?? 0) === 0,
      undefined,
      { timeout: 30_000, polling: 200 },
    );
  const waitScene = (key: string) =>
    page.waitForFunction(
      (k) =>
        (window as unknown as QAWindow).__sft
          ?.currentScene()
          .active.includes(k) ?? false,
      key,
      { timeout: 120_000, polling: 200 },
    );

  await page.evaluate(async () => {
    await (window as unknown as QAWindow).__sft!.actions.newGame(4242);
  });
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.clickIfPresent("btn-launch"),
  );
  await dismissDialogue();

  // Advance four real turns. Each end-turn runs the full simulation path and
  // leaves us on TurnReportScene; Continue returns to GalaxyMapScene.
  const endTurn = async () => {
    const ended = await page.evaluate(() => {
      const game = (
        window as unknown as {
          __SFT_GAME?: {
            scene: { getScene(key: string): unknown };
          };
        }
      ).__SFT_GAME;
      const hud = game?.scene.getScene("GameHUDScene") as {
        handleEndTurn?: () => void;
      } | null;
      if (!hud || typeof hud.handleEndTurn !== "function") return false;
      hud.handleEndTurn();
      return true;
    });
    expect(ended).toBe(true);
  };
  // Software-WebGL CI runs a 1× quarter playback for ~40-60s; clicking the
  // real Skip button (same as pace.spec) bounds the shard so the sibling
  // specs on this worker are not starved. A `0` hand-off delay means the
  // report opens on the same tick, so we also accept an already-open report.
  const finishPlayback = async () => {
    await page
      .waitForFunction(
        () =>
          (
            (window as unknown as QAWindow).__sft?.currentScene().active ?? []
          ).includes("TurnReportScene") ||
          ((window as unknown as QAWindow).__sft
            ?.list()
            .some((w) => w.testId === "btn-skip" && w.visible && w.enabled) ??
            false),
        undefined,
        { timeout: 120_000, polling: 100 },
      )
      .catch(() => undefined);
    const onReport = await page.evaluate(() =>
      (
        (window as unknown as QAWindow).__sft?.currentScene().active ?? []
      ).includes("TurnReportScene"),
    );
    if (!onReport) {
      await page.evaluate(() =>
        (window as unknown as QAWindow).__sft!.clickIfPresent("btn-skip"),
      );
    }
    await waitScene("TurnReportScene");
  };
  for (let i = 0; i < 4; i++) {
    await endTurn();
    await dismissDialogue();
    await finishPlayback();
    const cont = await page.evaluate(() =>
      (window as unknown as QAWindow).__sft!.clickIfPresent(
        "btn-report-continue",
      ),
    );
    if (!cont) {
      await page.evaluate(() =>
        (window as unknown as QAWindow).__sft!.click("btn-report-continue"),
      );
    }
    await waitScene("GalaxyMapScene");
    await dismissDialogue();
  }

  // A fifth end-turn puts the report at Q1 Y2 once state.turn is 5.
  await endTurn();
  await dismissDialogue();
  await finishPlayback();
  await waitNoModal();

  const before = await state();
  expect(before?.turn).toBe(6);
  const label = await page.evaluate(() => {
    const widgets = (window as unknown as QAWindow).__sft!.list();
    return widgets.find((w) => w.testId === "btn-report-continue")?.label;
  });
  expect(label).toBe("Continue to Q2 Y2 ▶");

  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t1-report-q5.png"),
  });

  await sft.click("btn-report-continue");
  await waitScene("GalaxyMapScene");
  // Rex can queue a direct transmission on the first map frame; clear any
  // late-arriving dialogue before capturing the map state.
  for (let i = 0; i < 8; i++) {
    await dismissDialogue();
    await page.waitForTimeout(200);
  }
  const after = await state();
  expect(after?.turn).toBe(before?.turn);
  await dismissDialogue();
  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t1-map-q5.png"),
  });

  expect(await active()).toContain("GalaxyMapScene");
});
