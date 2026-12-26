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
    };
    click(id: string): unknown;
    clickIfPresent(id: string): unknown;
    list(): Array<{ testId: string; label: string; visible: boolean }>;
    currentScene(): { active: string[] };
  };
};

const MODALS = [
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
      await page.evaluate(
        (testId) =>
          (window as unknown as QAWindow).__sft?.clickIfPresent(testId),
        id,
      );
    }
  };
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
  await dismissDialogue();

  // Advance four real turns. Each end-turn runs the full simulation path and
  // leaves us on TurnReportScene; Continue returns to GalaxyMapScene.
  for (let i = 0; i < 4; i++) {
    await page.waitForFunction(
      () =>
        (window as unknown as QAWindow).__sft
          ?.list()
          .some((w) => w.testId === "btn-end-turn" && w.visible) ?? false,
      undefined,
      { timeout: 120_000, polling: 200 },
    );
    await page.evaluate(() =>
      (window as unknown as QAWindow).__sft!.actions.endTurn(),
    );
    await dismissDialogue();
    await waitScene("TurnReportScene");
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
  await page.waitForFunction(
    () =>
      (window as unknown as QAWindow).__sft
        ?.list()
        .some((w) => w.testId === "btn-end-turn" && w.visible) ?? false,
    undefined,
    { timeout: 120_000, polling: 200 },
  );
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.actions.endTurn(),
  );
  await dismissDialogue();
  await waitScene("TurnReportScene");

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
  const after = await state();
  expect(after?.turn).toBe(before?.turn);
  await dismissDialogue();
  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t1-map-q5.png"),
  });

  expect(await active()).toContain("GalaxyMapScene");
});
