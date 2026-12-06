import { test, expect } from "./fixtures/sft.ts";

/**
 * Permanent pace / FPS spec for ST-PACE.
 *
 * Starts a Quick game through the real UI (same flow as e2e/full-loop.spec.ts),
 * plays PACE_TURNS turns (default 3; acceptance uses 10) and logs a per-turn
 * phase table (End Turn → Sim, playback, report, idle). On CI, turns after the
 * first use the real Skip button so the shard stays bounded; the first turn is
 * always 1x so the frame-time sample covers genuine playback.
 *
 * FPS floor: on a real GPU, p95 requestAnimationFrame delta must be <= 20 ms
 * (~50 fps) both during 1x playback and while the HUD is idle. Software GL
 * (SwiftShader / llvmpipe) cannot meet that floor: when WEBGL_debug_renderer_info
 * reports a software renderer the FPS assertion is skipped with an explicit
 * annotation and a `software-gl: skipped` log line — never a silent pass.
 * All other assertions (phase hand-offs, modal bound) still run.
 *
 * Use PACE_GPU=1 to launch Chromium with hardware-GPU flags on lab hardware
 * (headed if needed via the standard Playwright --headed flag). Note that
 * PACE_CHROMIUM_EXECUTABLE (a custom executable path, honoured standalone by
 * scripts/first-interactive.mjs and scripts/pace-timing.mjs) is also gated
 * behind PACE_GPU=1 here: it is only applied when the GPU launch path is
 * active, because its sole purpose in this spec is to pin the GPU launch to a
 * specific Chromium build on lab hardware.
 */

const VIEWPORT = { width: 1280, height: 720 };
const TURNS = Math.max(1, Number(process.env.PACE_TURNS ?? "3") || 3);
const TYPEWRITER_SKIP = { x: 700, y: 380 };
const DISMISS_RE = /^(btn-continue|modal-ok|btn-accept|btn-ok)/;
const CHOICE_RE = /^btn-choose$/;
const SAMPLE_MS = 5_000;
const P95_FLOOR_MS = 20;

if (process.env.PACE_GPU === "1") {
  test.use({
    launchOptions: {
      args: [
        "--enable-gpu",
        "--ignore-gpu-blocklist",
        "--enable-unsafe-swiftshader",
      ],
      ...(process.env.PACE_CHROMIUM_EXECUTABLE
        ? { executablePath: process.env.PACE_CHROMIUM_EXECUTABLE }
        : {}),
    },
  });
}

test.use({ video: "off" });

declare global {
  interface Window {
    __paceFrames?: number[];
  }
}

type QAWindow = {
  __sft?: {
    list(): { testId: string; visible: boolean; enabled: boolean }[];
    currentScene(): { active: string[] };
    modalStack(): { key?: string | null; scene: string }[];
    state(): {
      turn: number;
      gameOver: boolean;
      adviser?: { tutorialComplete?: boolean };
    };
    click(id: string): { ok?: boolean } | null;
  };
  __SFT_GAME?: {
    scene: {
      getScene(key: string): { switchContentScene(key: string): void };
    };
  };
  __paceFrames?: number[];
};

type PhaseRow = {
  turn: number;
  endTurnToSim: number;
  playback: number;
  report: number;
  idle: number;
  total: number;
  skipped: boolean;
  maxBlockingModals: number;
};

const round = (n: number) => Math.round(n);

function p95(values: number[]): number {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)
  ];
}

function printTable(rows: PhaseRow[], renderer: string): void {
  const headers = [
    "turn",
    "EndTurn→Sim",
    "playback",
    "report",
    "idle",
    "total",
    "skip",
    "maxModals",
  ];
  const cells = (r: PhaseRow): (string | number)[] => [
    r.turn,
    r.endTurnToSim,
    r.playback,
    r.report,
    r.idle,
    r.total,
    r.skipped ? "yes" : "no",
    r.maxBlockingModals,
  ];
  // Console table prints the requested phase table with aligned columns.
  console.log(`\nPACE phase table — ${TURNS} turns — renderer: ${renderer}`);
  console.log(
    headers.map((h, i) => String(h).padStart(i === 0 ? 4 : 12)).join(" "),
  );
  for (const r of rows) {
    console.log(
      cells(r)
        .map((c, i) => String(c).padStart(i === 0 ? 4 : 12))
        .join(" "),
    );
  }
  const median = (key: keyof PhaseRow) => {
    const sorted = rows.map((r) => r[key] as number).sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  console.log(
    `p50: ${[
      `EndTurn→Sim=${median("endTurnToSim")}`,
      `playback=${median("playback")}`,
      `report=${median("report")}`,
      `idle=${median("idle")}`,
      `total=${median("total")}`,
    ].join("  ")}  (ms)`,
  );
}

test.describe("Pace (ST-PACE)", () => {
  // CI is 5-8x slower than a dev machine on software GL: 10 turns of 1x
  // playback plus boot can exceed ten minutes there. All waits below are
  // generous; this outer bound covers the whole run.
  test.setTimeout(900_000);

  test("phase table, modal bound and FPS floor", async ({ page }, testInfo) => {
    await page.setViewportSize(VIEWPORT);
    await testInfo.attach("pace-config", {
      body: JSON.stringify({
        turns: TURNS,
        sampleMs: SAMPLE_MS,
        p95FloorMs: P95_FLOOR_MS,
      }),
      contentType: "application/json",
    });

    const wf = (fn: () => boolean, timeout: number, description: string) =>
      page
        .waitForFunction(fn, undefined, { timeout, polling: 50 })
        .catch(() => {
          throw new Error(
            `timed out waiting for ${description} (${timeout} ms)`,
          );
        });
    const widgetVisible = (id: string, timeout = 60_000) =>
      page.waitForFunction(
        (i) =>
          window.__sft?.list().some((w) => w.testId === i && w.visible) ??
          false,
        id,
        { timeout, polling: 50 },
      );
    const widgetRegistered = (id: string, timeout: number) =>
      page.waitForFunction(
        (i) => window.__sft?.list().some((w) => w.testId === i) ?? false,
        id,
        { timeout, polling: 50 },
      );
    const tryRegistered = (id: string, timeout: number) =>
      widgetRegistered(id, timeout).then(
        () => true,
        () => false,
      );
    const click = (id: string) =>
      page.evaluate((i) => {
        const t = performance.now();
        try {
          return { t, ok: Boolean(window.__sft?.click(i)?.ok) };
        } catch {
          return { t, ok: false };
        }
      }, id);
    const clickWhenReady = async (id: string, timeout = 120_000) => {
      await widgetVisible(id, timeout);
      const r = await click(id);
      expect(r.ok, `${id} click landed`).toBe(true);
      return r.t;
    };
    const skipTypewriter = () =>
      page.mouse.click(TYPEWRITER_SKIP.x, TYPEWRITER_SKIP.y);
    const snapshot = () =>
      page.evaluate(() => {
        const sft = window.__sft!;
        const s = sft.state();
        return {
          t: performance.now(),
          turn: s.turn,
          gameOver: s.gameOver,
          active: sft.currentScene().active,
          modals: sft.modalStack().length,
          widgets: sft
            .list()
            .filter((w) => w.visible && w.enabled)
            .map((w) => w.testId),
        };
      });
    const dismissOne = async (snap: Awaited<ReturnType<typeof snapshot>>) => {
      if (snap.modals > 0) await skipTypewriter();
      const id =
        snap.widgets.find((w) => DISMISS_RE.test(w)) ??
        snap.widgets.find((w) => CHOICE_RE.test(w));
      if (!id) return false;
      await click(id);
      await page.waitForTimeout(120);
      return true;
    };
    const startFrameSample = () =>
      page.evaluate(() => {
        const frames: number[] = [];
        window.__paceFrames = frames;
        let last: number | undefined;
        let alive = true;
        // Stop sampling after SAMPLE_MS + slack so a later phase cannot
        // contaminate the sample (the sampling window is enforced in Node).
        const deadline = performance.now() + 12_000;
        const tick = (t: number) => {
          if (!alive || t > deadline) return;
          if (last !== undefined) frames.push(t - last);
          last = t;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        (window as QAWindow & { __paceStop?: () => void }).__paceStop = () => {
          alive = false;
        };
      });
    const stopFrameSample = async () => {
      await page.evaluate(() => {
        (window as QAWindow & { __paceStop?: () => void }).__paceStop?.();
      });
      return page.evaluate(() => window.__paceFrames ?? []);
    };

    // ── boot + renderer ────────────────────────────────────────────────────
    await page.goto("/?debug=1");
    await wf(
      () =>
        (window as QAWindow).__sft
          ?.list()
          .some((w) => w.testId === "btn-new-game") ?? false,
      120_000,
      "main menu",
    );
    const renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl");
      const ext = gl?.getExtension("WEBGL_debug_renderer_info");
      return gl && ext
        ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
        : "unknown";
    });
    const software = /SwiftShader|llvmpipe|Software/i.test(renderer);
    testInfo.annotations.push({ type: "renderer", description: renderer });
    console.log(`pace: renderer=${renderer}${software ? " (software)" : ""}`);

    // ── Quick game via the real UI ─────────────────────────────────────────
    await clickWhenReady("btn-new-game");
    await clickWhenReady("btn-quick");
    await clickWhenReady("btn-launch");
    await wf(
      () =>
        window.__sft?.currentScene().active.includes("GameHUDScene") ?? false,
      120_000,
      "GameHUDScene",
    );

    // Rex intro + tutorial. Mirrors scripts/pace-timing.mjs: skip each
    // typewriter with a real pointer click so CI software GL cannot stall it.
    await widgetRegistered("btn-let-s-go", 180_000);
    await skipTypewriter();
    await widgetVisible("btn-let-s-go", 60_000);
    await click("btn-let-s-go");
    const tutorialDeadline = Date.now() + 180_000;
    while (
      !(await page.evaluate(
        () => window.__sft?.state().adviser?.tutorialComplete === true,
      ))
    ) {
      if (Date.now() > tutorialDeadline) throw new Error("tutorial timed out");
      if (await tryRegistered("btn-i-ll-pick-one", 3_000)) {
        await skipTypewriter();
        await widgetVisible("btn-i-ll-pick-one", 60_000);
        await click("btn-i-ll-pick-one");
        await widgetVisible("btn-create-route-enter", 60_000);
        await page.evaluate(() => window.__sft!.actions.selectFirstFinderRow());
        await click("btn-create-route-enter");
        await page.waitForTimeout(300);
        continue;
      }
      if (await tryRegistered("btn-do-it-for-me", 3_000)) {
        await skipTypewriter();
        await widgetVisible("btn-do-it-for-me", 60_000);
        await click("btn-do-it-for-me");
        continue;
      }
      if (await tryRegistered("btn-continue", 15_000)) {
        await skipTypewriter();
        await widgetVisible("btn-continue", 60_000);
        await click("btn-continue");
        await page.waitForTimeout(400);
      }
    }

    // Settle any leftover tutorial modal before the first timed turn.
    for (let i = 0; i < 40; i++) {
      const s = await snapshot();
      if (s.modals === 0 && s.widgets.includes("btn-end-turn")) break;
      if (!(await dismissOne(s))) await page.waitForTimeout(250);
    }
    await page.waitForTimeout(500);

    const rows: PhaseRow[] = [];
    let playbackFrames: number[] = [];
    let idleFrames: number[] = [];

    for (let n = 1; n <= TURNS; n++) {
      const tClick = await clickWhenReady("btn-end-turn", 120_000);
      let maxBlockingModals = 0;
      let tSim: number | undefined;
      const simDeadline = Date.now() + 120_000;
      for (;;) {
        // Read the time of the playback transition inside the page so every
        // phase timestamp shares the browser clock (no Node round-trip skew).
        const s = await page.evaluate(() => {
          const sft = window.__sft!;
          const state = sft.state();
          return {
            t: performance.now(),
            turn: state.turn,
            gameOver: state.gameOver,
            active: sft.currentScene().active,
            modals: sft.modalStack().length,
            widgets: sft
              .list()
              .filter((w) => w.visible && w.enabled)
              .map((w) => w.testId),
          };
        });
        maxBlockingModals = Math.max(maxBlockingModals, s.modals);
        if (s.active.includes("SimPlaybackScene")) {
          tSim ??= s.t;
          break;
        }
        if (s.gameOver) throw new Error(`game over at turn ${n}`);
        if (Date.now() > simDeadline) throw new Error(`turn ${n}: no playback`);
        if (!(await dismissOne(s))) await page.waitForTimeout(50);
      }
      tSim ??= tClick;

      // The first turn is always 1x so the rAF sample covers real playback.
      // Later CI turns use the real Skip button to bound shard time.
      const useSkip = n > 1 && Boolean(process.env.CI);
      if (n === 1) await startFrameSample();
      if (useSkip) {
        await page.waitForFunction(
          () =>
            Boolean(
              window.__sft?.currentScene().active.includes("TurnReportScene") ||
              window.__sft
                ?.list()
                .some((w) => w.testId === "btn-skip" && w.visible && w.enabled),
            ),
          undefined,
          { timeout: 120_000, polling: 50 },
        );
        if (
          !(await page.evaluate(() =>
            window.__sft!.currentScene().active.includes("TurnReportScene"),
          ))
        ) {
          await click("btn-skip");
        }
      }
      const reportDeadline = Date.now() + 180_000;
      await page.waitForFunction(
        () =>
          window.__sft?.currentScene().active.includes("TurnReportScene") ??
          false,
        undefined,
        { timeout: reportDeadline - Date.now(), polling: 50 },
      );
      if (n === 1) {
        // Stop sampling as soon as the report opens; the first 1x playback
        // is ~7 s, so the window covers >= 5 s. If it was shorter, keep the
        // sampler running through the report before stamping the hand-off.
        playbackFrames = await stopFrameSample();
        const sampleMs = playbackFrames.reduce((a, b) => a + b, 0);
        if (sampleMs < SAMPLE_MS) {
          await startFrameSample();
          await page.waitForTimeout(SAMPLE_MS - sampleMs);
          playbackFrames = await stopFrameSample();
        }
        testInfo.annotations.push({
          type: "playback-frame-sample",
          description: `${playbackFrames.length} rAF deltas, ${Math.round(playbackFrames.reduce((a, b) => a + b, 0))} ms`,
        });
      }
      const tReport = await snapshot();
      maxBlockingModals = Math.max(maxBlockingModals, tReport.modals);
      expect(
        maxBlockingModals,
        `turn ${n}: at most 1 blocking modal at a time (ticket-2 bound)`,
      ).toBeLessThanOrEqual(1);

      const tDismiss = await page.evaluate(() => {
        const t = performance.now();
        (window as QAWindow)
          .__SFT_GAME!.scene.getScene("GameHUDScene")
          .switchContentScene("GalaxyMapScene");
        return t;
      });
      const idleDeadline = Date.now() + 180_000;
      let tReady: number | undefined;
      for (;;) {
        // Bound the loop up front so the `continue` below (a failed idle
        // recheck that goes back to the top) still hits the deadline instead
        // of only the 900 s test timeout.
        if (Date.now() > idleDeadline)
          throw new Error(`turn ${n}: idle timed out`);
        const s = await snapshot();
        maxBlockingModals = Math.max(maxBlockingModals, s.modals);
        expect(
          maxBlockingModals,
          `turn ${n}: at most 1 blocking modal at a time (ticket-2 bound)`,
        ).toBeLessThanOrEqual(1);
        const idle =
          s.modals === 0 &&
          s.widgets.includes("btn-end-turn") &&
          !s.active.includes("TurnReportScene") &&
          !s.active.includes("SimPlaybackScene");
        if (idle) {
          await page.waitForTimeout(150);
          const s2 = await snapshot();
          if (s2.modals === 0 && s2.widgets.includes("btn-end-turn")) {
            tReady = s.t;
            break;
          }
          continue;
        }
        if (s.gameOver) break;
        if (!(await dismissOne(s))) await page.waitForTimeout(100);
      }
      const after = await snapshot();
      const ready = tReady ?? after.t;
      const sim = tSim ?? tClick;
      rows.push({
        turn: n,
        endTurnToSim: round(sim - tClick),
        playback: round(tReport.t - sim),
        report: round(tDismiss - tReport.t),
        idle: round(ready - tDismiss),
        total: round(ready - tClick),
        skipped: useSkip,
        maxBlockingModals,
      });
      if (after.gameOver) break;
      if (n === TURNS) {
        // Measure idle HUD frame times only while the game is still running.
        await startFrameSample();
        await page.waitForTimeout(SAMPLE_MS);
        idleFrames = await stopFrameSample();
        testInfo.annotations.push({
          type: "idle-frame-sample",
          description: `${idleFrames.length} rAF deltas`,
        });
      }
    }

    printTable(rows, renderer);
    expect(rows.length, "at least one turn was measured").toBeGreaterThan(0);
    for (const r of rows) {
      expect(
        r.maxBlockingModals,
        `turn ${r.turn}: at most 1 blocking modal at a time`,
      ).toBeLessThanOrEqual(1);
    }

    if (software) {
      testInfo.annotations.push({
        type: "fps-skip",
        description: `software GL renderer: ${renderer}; FPS assertion skipped`,
      });
      console.log("software-gl: skipped");
      return;
    }

    for (const [label, frames] of [
      ["playback", playbackFrames],
      ["idle", idleFrames],
    ] as const) {
      expect(
        frames.length,
        `${label}: at least 5 s of rAF deltas`,
      ).toBeGreaterThan(60);
      const p = p95(frames);
      console.log(`${label}: p95=${round(p)}ms fps=${round(1000 / p)}`);
      expect(
        p,
        `${label}: p95 frame time <= ${P95_FLOOR_MS} ms (~50 fps)`,
      ).toBeLessThanOrEqual(P95_FLOOR_MS);
    }
  });
});
