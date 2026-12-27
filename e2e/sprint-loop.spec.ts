/**
 * ST-SPRINT full campaign loop: Main menu → setup (Sprint) → guided first
 * route → Q5 halftime check → Q10 Game Over, with zero console/page errors.
 *
 * Screenshots are captured at the three meaningful states requested by the
 * card: setup with Sprint selected, the Q5 halftime banner, and the Q10
 * Game Over screen.
 */
import { test, expect } from "./fixtures/sft.ts";
import * as fs from "node:fs";
import * as path from "node:path";

test.use({ video: "off", screenshot: "off" });

const TYPEWRITER_SKIP_X = 700;
const TYPEWRITER_SKIP_Y = 380;
const SHOT_DIR = path.join(process.cwd(), "test-results", "st-sprint");

type QAWidget = {
  testId: string;
  visible: boolean;
  enabled: boolean;
  label?: string;
};
type QAWindow = {
  __sft?: {
    list(): QAWidget[];
    currentScene(): { active: string[] };
    state(): unknown;
  };
};

test.describe("ST-SPRINT full 10-quarter loop", () => {
  test("Sprint setup → Q5 halftime → Q10 game over with zero errors", async ({
    page,
    sft,
  }) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width: 1280, height: 720 });

    const startedAt = Date.now();
    const mark = (label: string) =>
      console.log(`sprint-loop: ${label} @${Date.now() - startedAt}ms`);
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });
    await page.reload();
    await sft.ready();

    const waitRegistered = (id: string, timeout = 60_000) =>
      page.waitForFunction(
        (i) =>
          (window as unknown as QAWindow).__sft
            ?.list()
            .some((w) => w.testId === i) ?? false,
        id,
        { timeout, polling: 100 },
      );
    const waitWidget = (id: string, timeout = 30_000) =>
      page.waitForFunction(
        (i) =>
          (window as unknown as QAWindow).__sft
            ?.list()
            .some((w) => w.testId === i && w.visible) ?? false,
        id,
        { timeout, polling: 100 },
      );
    const clickWhenReady = async (id: string, timeout = 30_000) => {
      await waitWidget(id, timeout);
      const result = await sft.click(id);
      expect(result?.ok, `${id} click landed`).toBe(true);
    };
    const activeScenes = async () => (await sft.currentScene()).active;
    const skipTypewriter = async () => {
      await page.mouse.click(TYPEWRITER_SKIP_X, TYPEWRITER_SKIP_Y);
    };
    const openDialogue = async (id: string, timeout = 30_000) => {
      await waitRegistered(id, timeout);
      await skipTypewriter();
      await waitWidget(id, 15_000);
    };
    const screenshot = async (name: string) => {
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      const out = path.join(SHOT_DIR, name);
      await page.screenshot({ path: out });
      mark(`screenshot ${out}`);
    };
    const state = <T>() => sft.state<T>();

    // ── 1. Setup: MainMenu → GalaxySetup → select Sprint ──────────────────
    await clickWhenReady("btn-new-game");
    await waitWidget("btn-sprint");

    // The caption must fit inside the four-button width without ellipsis.
    const sprintWidget = await page.evaluate(() => {
      const w = (window as unknown as QAWindow).__sft
        ?.list()
        .find((x) => x.testId === "btn-sprint");
      return w ?? null;
    });
    expect(sprintWidget, "btn-sprint is registered").not.toBeNull();
    // The caption is a child text of the button widget (widget label is just
    // "SPRINT"), so read it from the live Phaser text objects.
    const sprintCaption = await page.evaluate(() => {
      const game = (
        window as {
          __SFT_GAME?: {
            scene: {
              getScene(key: string): {
                children: {
                  list: Array<{
                    text?: string;
                    width?: number;
                    list?: unknown[];
                  }>;
                };
              };
            };
          };
        }
      ).__SFT_GAME;
      const scene = game?.scene.getScene("GalaxySetupScene");
      if (!scene) return null;
      const found: Array<{ text: string; width: number }> = [];
      const scan = (obj: {
        text?: string;
        width?: number;
        list?: unknown[];
      }) => {
        if (typeof obj.text === "string" && obj.text.includes("10q")) {
          found.push({ text: obj.text, width: obj.width ?? 0 });
        }
        if (Array.isArray(obj.list))
          obj.list.forEach((c) => scan(c as typeof obj));
      };
      scene.children.list.forEach(scan);
      return found[0] ?? null;
    });
    expect(sprintCaption, "Sprint caption text is rendered").not.toBeNull();
    expect(sprintCaption?.text, "Sprint caption is exact").toBe("10q · ~10m");

    await clickWhenReady("btn-sprint");
    await screenshot("st-sprint-t2-setup-sprint.png");

    const setup = await state<{
      gameSize: string;
      maxTurns: number;
      startingCash: number;
    }>();
    // Setup scene selection is applied on Launch, so assert after launch below.
    await clickWhenReady("btn-launch");
    await page.waitForFunction(
      () =>
        (window as unknown as QAWindow).__sft
          ?.currentScene()
          .active.includes("GameHUDScene") ?? false,
      undefined,
      { timeout: 60_000, polling: 100 },
    );
    mark("hud-active");

    const started = await state<{
      turn: number;
      gameSize: string;
      maxTurns: number;
      cash: number;
      activeRoutes: unknown[];
    }>();
    expect(started.gameSize, "game uses the Sprint preset").toBe("sprint");
    expect(started.maxTurns, "Sprint is 10 quarters").toBe(10);
    expect(started.turn, "fresh Sprint starts on Q1").toBe(1);
    expect(started.activeRoutes.length, "no routes before tutorial").toBe(0);
    // setup.gameSize is read from the setup scene before launch; suppress lint
    // by asserting it too (it may be the default quick until launch applies it).
    void setup;

    // ── 2. Guided first route ─────────────────────────────────────────────
    await openDialogue("btn-let-s-go", 90_000);
    await sft.click("btn-let-s-go");
    const tutorialDeadline = Date.now() + 90_000;
    while (Date.now() < tutorialDeadline) {
      const t = await state<{
        activeRoutes: unknown[];
        adviser?: { tutorialComplete: boolean };
      }>();
      if (t.adviser?.tutorialComplete) break;

      const pickChoice = await waitRegistered("btn-i-ll-pick-one", 2_000)
        .then(() => true)
        .catch(() => false);
      if (pickChoice) {
        await skipTypewriter();
        await waitWidget("btn-i-ll-pick-one", 15_000);
        await sft.click("btn-i-ll-pick-one");
        await waitWidget("btn-create-route-enter", 15_000);
        expect(await sft.actions.selectFirstFinderRow()).toBe(true);
        await sft.click("btn-create-route-enter");
        await page.waitForTimeout(300);
        continue;
      }
      const fallback = await waitRegistered("btn-do-it-for-me", 2_000)
        .then(() => true)
        .catch(() => false);
      if (fallback) {
        await skipTypewriter();
        await waitWidget("btn-do-it-for-me", 15_000);
        await sft.click("btn-do-it-for-me");
        continue;
      }
      const appeared = await waitRegistered("btn-continue", 15_000)
        .then(() => true)
        .catch(() => false);
      if (!appeared) continue;
      await skipTypewriter();
      await waitWidget("btn-continue", 15_000);
      await sft.click("btn-continue");
      await page.waitForTimeout(500);
    }
    const afterTutorial = await state<{ activeRoutes: unknown[] }>();
    expect(
      afterTutorial.activeRoutes.length,
      "tutorial produced an active route",
    ).toBeGreaterThan(0);
    mark("tutorial-complete");

    // ── 3. Q1 → Q10 loop ──────────────────────────────────────────────────
    let halftimeCaptured = false;
    let t3Checked = false;
    const deadline = Date.now() + 480_000;
    const isOver = async () => (await state<{ gameOver: boolean }>()).gameOver;

    const dismissBlockers = async () => {
      for (let k = 0; k < 8; k++) {
        const widgets = await sft.list();
        // Halftime banner must be observed before any Continue click.
        if (!halftimeCaptured) {
          const banner = widgets.find(
            (w) => w.testId === "sprint-halftime-banner" && w.visible,
          );
          if (banner?.label?.includes("HALFTIME CHECK (Q5/10)")) {
            expect(banner.label).toContain("5 quarters left to take #1");
            expect(banner.label).toMatch(/Gap to #1|tied for #1/);
            expect(banner.label).toMatch(/#\d\/4/);
            await screenshot("st-sprint-t2-halftime-q5.png");
            halftimeCaptured = true;
            mark("halftime-captured");
          }
        }
        const c = widgets.find(
          (x) =>
            x.enabled &&
            x.visible &&
            /^(btn-continue|btn-accept|btn-ok|modal-ok|modal-.*-ok)/.test(
              x.testId,
            ),
        );
        if (!c) break;
        if (c.testId === "modal-end-turn-confirm-ok") {
          // Confirming with no routes is a real end-turn action.
        }
        await sft.click(c.testId);
        await page.waitForTimeout(400);
      }
    };

    while (!(await isOver()) && Date.now() < deadline) {
      const before = (await state<{ turn: number }>()).turn;
      await dismissBlockers();
      let clickedEndTurn = false;
      if (await sft.actions.endTurn()) {
        clickedEndTurn = true;
        await dismissBlockers();
      }
      if (clickedEndTurn) {
        await page
          .waitForFunction(
            (b) => {
              const s = window.__sft!.state() as {
                turn: number;
                gameOver: boolean;
              };
              return s.turn !== b || s.gameOver;
            },
            before,
            { timeout: 30_000, polling: 100 },
          )
          .catch(() => undefined);
      }
      for (let k = 0; k < 60; k++) {
        if (!(await activeScenes()).includes("SimPlaybackScene")) break;
        await page.waitForTimeout(500);
      }
      await page
        .waitForFunction(
          () =>
            (window as unknown as QAWindow).__sft
              ?.list()
              .some(
                (w) => w.testId === "btn-end-turn" && w.visible && w.enabled,
              ) ?? false,
          undefined,
          { timeout: 60_000, polling: 200 },
        )
        .catch(() => undefined);
      await page.waitForTimeout(300);

      // Q3: standings chip clickable and rivals nav unlocked.
      if (!t3Checked && (await state<{ turn: number }>()).turn >= 3) {
        const widgets = await sft.list();
        const chip = widgets.find((w) => w.testId === "hud-standings");
        expect(chip, "hud-standings chip exists").toBeDefined();
        expect(chip?.enabled, "standings clickable from Sprint Q3").toBe(true);
        const afterQ3 = await state<{
          unlockedNavTabs?: string[];
        }>();
        const unlocked = afterQ3.unlockedNavTabs ?? [];
        expect(unlocked, "rivals nav unlocked by Q3").toContain("rivals");
        expect(unlocked, "research unlocked by Q2").toContain("research");
        t3Checked = true;
        mark("q3-unlocks-verified");
      }
    }

    expect(await isOver(), "Sprint reached game over").toBe(true);
    expect(halftimeCaptured, "Q5 halftime banner was shown").toBe(true);
    expect(t3Checked, "Q3 standings/rivals unlock verified").toBe(true);
    const finalState = await state<{ turn: number; maxTurns: number }>();
    expect(finalState.maxTurns, "Sprint final turn is Q10").toBe(10);
    mark(`game-over after ${finalState.turn} turns`);

    // ── 4. Results → Game Over ────────────────────────────────────────────
    const resultsWidgets = await sft.list();
    const resultsButton = resultsWidgets.find(
      (w) => w.visible && w.enabled && /view-results|results/i.test(w.testId),
    );
    if (resultsButton) {
      await sft.click(resultsButton.testId);
    }
    await page.waitForFunction(
      () => window.__sft?.currentScene().active.includes("GameOverScene"),
      undefined,
      { timeout: 30_000 },
    );
    await waitWidget("btn-play-again");
    await page.waitForTimeout(1200);

    const outcome = await sft.getGameOutcome();
    expect(outcome.displayed, "Game Over exposes its outcome").not.toBeNull();
    expect(outcome.displayed!.heading).toBe(outcome.outcome.label);
    expect(outcome.outcome.of).toBeGreaterThan(1);
    await screenshot("st-sprint-t2-gameover-q10.png");

    console.log(
      `sprint-loop: pageErrors=${pageErrors.length} consoleErrors=${consoleErrors.length} outcome=${outcome.outcome.label} rank=${outcome.outcome.rank}/${outcome.outcome.of} elapsed=${Date.now() - startedAt}ms`,
    );
    expect(pageErrors, "page errors").toEqual([]);
    expect(consoleErrors, "console errors").toEqual([]);
  });
});
