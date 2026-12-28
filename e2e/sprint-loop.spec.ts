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
  }, testInfo) => {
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
    // Scene transitions can briefly tear down the QA bridge; treat that as
    // "no known scene" instead of failing the whole campaign on a race.
    const activeScenes = async (): Promise<string[]> =>
      await page.evaluate(
        () =>
          (window as unknown as QAWindow).__sft?.currentScene()?.active ?? [],
      );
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
      // CI only uploads `test-results/` on failure; attaching the PNG to the
      // test report exposes it on green runs too (no .github/ change needed).
      await testInfo.attach(name, { path: out, contentType: "image/png" });
      mark(`screenshot ${out}`);
    };
    const state = <T>() => sft.state<T>();

    // ── 1. Setup: MainMenu → GalaxySetup → select Sprint ──────────────────
    await waitRegistered("btn-new-game");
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
    const sprintCaptions = await page.evaluate(() => {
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
      const found: string[] = [];
      const scan = (obj: {
        text?: string;
        width?: number;
        list?: unknown[];
      }) => {
        // Exact match only: any "…"/"..." variant is a clipped caption.
        if (typeof obj.text === "string" && obj.text.startsWith("10q")) {
          found.push(obj.text);
        }
        if (Array.isArray(obj.list))
          obj.list.forEach((c) => scan(c as typeof obj));
      };
      scene.children.list.forEach(scan);
      return found;
    });
    expect(
      sprintCaptions,
      "the exact untruncated Sprint caption is rendered",
    ).toContain("10q · ~10m");
    expect(
      sprintCaptions?.every((caption) => caption === "10q · ~10m") ?? false,
      "no clipped Sprint caption variant is rendered",
    ).toBe(true);

    await clickWhenReady("btn-sprint");
    await screenshot("st-sprint-t2-setup-sprint.png");

    // Setup-scene state has no preset field; the real assertion is on the
    // game state after Launch below.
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
    let endTurnActions = 0;
    const observedTurns = new Set<number>();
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
            // The banner is one of three valid lines depending on where the
            // player stands after Q5:
            //   • sole leader  → "You lead #2 by §N. … stay #1."
            //   • tied at #1   → "You are tied for #1. … take #1."
            //   • chasing      → "Gap to #1: §N. … take #1."
            const line = banner.label;
            expect(line, "banner shows the rank out of 4").toMatch(/#\d\/4/);
            if (line.includes("You lead #2 by ")) {
              // Sole leader: defends the spot, never called tied.
              expect(line).toContain("5 quarters left to stay #1");
              expect(line).not.toContain("take #1");
              expect(line).not.toContain("tied for #1");
              expect(line).toMatch(/You lead #2 by §[\d,]+\./);
            } else if (line.includes("tied for #1")) {
              expect(line).toContain("5 quarters left to take #1");
            } else {
              // Chasing the leader: gap line.
              expect(line).toMatch(/Gap to #1: §[\d,]+\./);
              expect(line).toContain("5 quarters left to take #1");
            }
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
        await sft.click(c.testId);
        await page.waitForTimeout(400);
      }
    };

    while (!(await isOver()) && Date.now() < deadline) {
      const before = (await state<{ turn: number }>()).turn;
      observedTurns.add(before);
      await dismissBlockers();
      let clickedEndTurn = false;
      if (await sft.actions.endTurn()) {
        clickedEndTurn = true;
        endTurnActions++;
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
        await page.waitForFunction(
          () =>
            (window as unknown as QAWindow).__sft
              ?.list()
              .some(
                (w) =>
                  w.testId === "hud-standings" &&
                  w.visible &&
                  w.enabled &&
                  (w.label ?? "").includes("Rank #"),
              ) ?? false,
          undefined,
          { timeout: 30_000, polling: 100 },
        );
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

        // Clicking the chip must actually open the rival standings view:
        // the Rivals/Competition scene becomes the active content scene.
        const chipClick = await sft.click("hud-standings");
        expect(chipClick?.ok, "hud-standings chip click landed").toBe(true);
        await page.waitForFunction(
          () =>
            window.__sft?.currentScene().active.includes("CompetitionScene") ??
            false,
          undefined,
          { timeout: 15_000, polling: 100 },
        );
        mark("q3-standings-opened-competition-scene");
        // Return to the galaxy map (the Rivals view is a content scene like
        // any other; the HUD's company-name chip opens the map, and the
        // end-turn button stays reachable from any content scene).
        await page.evaluate(() => {
          window.__SFT_GAME?.scene
            .getScene("GameHUDScene")
            ?.switchContentScene?.("GalaxyMapScene");
        });
        await page.waitForFunction(
          () =>
            window.__sft?.currentScene().active.includes("GalaxyMapScene") ??
            false,
          undefined,
          { timeout: 15_000, polling: 100 },
        );
        t3Checked = true;
        mark("q3-unlocks-verified");
      }
    }

    expect(await isOver(), "Sprint reached game over").toBe(true);
    expect(halftimeCaptured, "Q5 halftime banner was shown").toBe(true);
    expect(t3Checked, "Q3 standings/rivals unlock verified").toBe(true);
    for (let q = 1; q <= 10; q++) {
      expect(observedTurns.has(q), `Q${q} was actually played`).toBe(true);
    }
    expect(
      endTurnActions,
      "all ten quarters were ended via the real end-turn action",
    ).toBe(10);
    const finalState = await state<{ turn: number; maxTurns: number }>();
    expect(finalState.maxTurns, "Sprint final turn is Q10").toBe(10);
    expect(
      finalState.turn,
      "game over is recorded only after Q10 was resolved",
    ).toBe(11);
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
    const subtitleTexts = await page.evaluate(() => {
      const scene = (
        window as {
          __SFT_GAME?: {
            scene: {
              getScene(key: string): {
                children: { list: Array<{ text?: string; list?: unknown[] }> };
              };
            };
          };
        }
      ).__SFT_GAME?.scene.getScene("GameOverScene");
      const texts: string[] = [];
      const scan = (obj: { text?: string; list?: unknown[] }) => {
        if (typeof obj.text === "string") texts.push(obj.text);
        if (Array.isArray(obj.list))
          obj.list.forEach((c) => scan(c as typeof obj));
      };
      scene?.children.list.forEach((child) => scan(child));
      return texts;
    });
    const subtitle = subtitleTexts.find(
      (text) =>
        text.includes("finished #") ||
        text.includes("bankrupt") ||
        text.includes("Congratulations"),
    );
    expect(subtitle, "Game Over subtitle is rendered").toBeDefined();
    if (outcome.outcome.kind === "bankruptcy") {
      expect(
        subtitle,
        "bankruptcy copy does not claim a Sprint finale",
      ).not.toContain("Q10");
      expect(subtitle).not.toContain("Sprint won");
    } else {
      expect(
        subtitle,
        "completed Sprint copy names the final quarter",
      ).toContain("Q10");
    }
    await screenshot("st-sprint-t2-gameover-q10.png");

    console.log(
      `sprint-loop: pageErrors=${pageErrors.length} consoleErrors=${consoleErrors.length} outcome=${outcome.outcome.label} rank=${outcome.outcome.rank}/${outcome.outcome.of} elapsed=${Date.now() - startedAt}ms`,
    );
    expect(pageErrors, "page errors").toEqual([]);
    expect(consoleErrors, "console errors").toEqual([]);
  });
});
