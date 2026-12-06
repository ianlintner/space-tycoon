#!/usr/bin/env node
/**
 * Passive-turn phase timing (ST-PACE). Local / close-card tool — NOT run in CI.
 *
 *   node scripts/pace-timing.mjs [--turns 10] [--label before|after]
 *                                [--json <path>] [--no-build]
 *
 * Builds the game (unless --no-build), serves it with `vite preview` on a free
 * port, starts a fresh Quick game through the real UI (same flow as
 * e2e/full-loop.spec.ts), then plays N consecutive turns passively at 1x: no
 * route / fleet actions, only End Turn plus dismissing whatever blocks.
 *
 * Timing method: a sampler installed in the page (setInterval, 20 ms) logs
 * scene/modal transitions with `performance.now()`, and every click the driver
 * makes is stamped with `performance.now()` inside page.evaluate, so all
 * timestamps share the browser clock (no Node round-trip skew beyond the
 * <=20 ms sampler tick). See docs/analysis/pace-baseline.md.
 */
import { chromium } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

// ── args ────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const TURNS = Number(opt("turns", "10"));
const LABEL = opt("label", "before");
const JSON_PATH = opt("json", null);
const NO_BUILD = argv.includes("--no-build");
const VIEWPORT = { width: 1280, height: 720 };
const TYPEWRITER_SKIP = { x: 700, y: 380 };
const DISMISS_RE = /^(btn-continue|modal-ok|btn-accept|btn-ok)/;
// Dilemma dialogues have no Continue: a passive player takes the first option.
const CHOICE_RE = /^btn-choose$/;

class PhaseTimeout extends Error {}
const log = (m) => console.error(`[pace] ${m}`);
const round = (x) => Math.round(x);

// ── helpers ─────────────────────────────────────────────────────────────────
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1);
  return s[Math.max(0, idx)];
};

async function main() {
  if (!NO_BUILD) {
    log("npm run build …");
    const r = spawnSync("npm", ["run", "build"], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("npm run build failed");
  }
  const port = await freePort();
  const server = spawn(
    "npx",
    [
      "vite",
      "preview",
      "--port",
      String(port),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { stdio: "ignore", detached: true },
  );
  const killServer = () => {
    try {
      process.kill(-server.pid);
    } catch {
      /* already gone */
    }
  };
  process.on("exit", killServer);
  const url = `http://127.0.0.1:${port}/?debug=1`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      /* not up yet */
    }
    if (i === 99) throw new Error("vite preview did not start");
    await new Promise((r) => setTimeout(r, 200));
  }

  const browser = await chromium.launch(
    process.env.PACE_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PACE_CHROMIUM_EXECUTABLE }
      : {},
  );
  try {
    return await run(browser, url);
  } finally {
    await browser.close();
    killServer();
  }
}

async function run(browser, url) {
  const page = await browser.newPage({ viewport: VIEWPORT });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(url);

  const phase = { name: "boot" };
  const wf = (fn, arg, timeout = 60_000) =>
    page.waitForFunction(fn, arg, { timeout, polling: 50 }).catch((e) => {
      throw new PhaseTimeout(
        `timed out in phase "${phase.name}" after ${timeout} ms: ${String(e.message).split("\n")[0]}`,
      );
    });
  const widgetVisible = (id, timeout) =>
    wf(
      (i) => window.__sft?.list().some((w) => w.testId === i && w.visible),
      id,
      timeout,
    );
  /** Click via __sft, returning the browser-clock time of the click. */
  const click = (id) =>
    page.evaluate((i) => {
      const t = performance.now();
      try {
        const r = window.__sft.click(i);
        return { t, ok: !!r?.ok };
      } catch {
        // widget vanished between listing and clicking (modal closing)
        return { t, ok: false };
      }
    }, id);
  const clickWhenReady = async (id, timeout = 60_000) => {
    await widgetVisible(id, timeout);
    const r = await click(id);
    if (!r.ok)
      throw new PhaseTimeout(
        `click on ${id} did not land (phase "${phase.name}")`,
      );
    return r.t;
  };
  const skipTypewriter = () =>
    page.mouse.click(TYPEWRITER_SKIP.x, TYPEWRITER_SKIP.y);

  await wf(
    () => window.__sft?.list().some((w) => w.testId === "btn-new-game"),
    null,
    90_000,
  );

  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    return gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  const browserVersion = browser.version();

  // ── in-page sampler ───────────────────────────────────────────────────────
  await page.evaluate(() => {
    const rec = {
      scenes: [], // {t, active:[...]} on every change of the active scene set
      modals: [], // {t, sig, key}      one per newly appearing modal layer
      toasts: [], // {t, name}          SimPlaybackScene event popups
    };
    window.__pace = rec;
    let lastScenes = "";
    let prevSigs = new Set();
    setInterval(() => {
      const t = performance.now();
      const sft = window.__sft;
      if (!sft) return;
      const active = sft.currentScene().active.slice().sort();
      const key = active.join(",");
      if (key !== lastScenes) {
        lastScenes = key;
        rec.scenes.push({ t, active });
      }
      const sigs = new Set();
      for (const m of sft.modalStack()) {
        const sig = `${m.scene}|${m.key}|${(m.texts ?? []).slice(0, 2).join("/")}`;
        sigs.add(sig);
        if (!prevSigs.has(sig)) rec.modals.push({ t, sig, key: m.key });
      }
      prevSigs = sigs;
      // Event "toasts": wrap SimPlaybackScene.showEventPopup once.
      const sim = window.__SFT_GAME?.scene.getScene("SimPlaybackScene");
      if (
        sim &&
        !sim.__paceWrapped &&
        typeof sim.showEventPopup === "function"
      ) {
        const orig = sim.showEventPopup.bind(sim);
        sim.showEventPopup = (name, ...rest) => {
          rec.toasts.push({ t: performance.now(), name });
          return orig(name, ...rest);
        };
        sim.__paceWrapped = true;
      }
    }, 20);
  });

  // ── new Quick game via the real UI ────────────────────────────────────────
  phase.name = "menu → new game wizard";
  await clickWhenReady("btn-new-game");
  await clickWhenReady("btn-quick");
  await clickWhenReady("btn-launch");
  phase.name = "launch → GameHUDScene";
  await wf(
    () => window.__sft.currentScene().active.includes("GameHUDScene"),
    null,
    90_000,
  );

  // ── Rex intro + tutorial (needs one route; same flow as full-loop.spec) ───
  phase.name = "Rex intro";
  const registered = (id, timeout) =>
    wf((i) => window.__sft.list().some((w) => w.testId === i), id, timeout);
  const tryRegistered = (id, timeout) =>
    registered(id, timeout).then(
      () => true,
      () => false,
    );
  await registered("btn-let-s-go", 120_000);
  await skipTypewriter();
  await widgetVisible("btn-let-s-go", 20_000);
  await click("btn-let-s-go");
  phase.name = "tutorial";
  const tutDeadline = Date.now() + 120_000;
  const tutorialDone = () =>
    page.evaluate(
      () => window.__sft.state().adviser?.tutorialComplete === true,
    );
  while (!(await tutorialDone())) {
    if (Date.now() > tutDeadline)
      throw new PhaseTimeout('timed out in phase "tutorial" (120 s)');
    if (await tryRegistered("btn-i-ll-pick-one", 2_000)) {
      await skipTypewriter();
      await widgetVisible("btn-i-ll-pick-one", 15_000);
      await click("btn-i-ll-pick-one");
      await widgetVisible("btn-create-route-enter", 15_000);
      await page.evaluate(() => window.__sft.actions.selectFirstFinderRow());
      await click("btn-create-route-enter");
      await page.waitForTimeout(300);
      continue;
    }
    if (await tryRegistered("btn-do-it-for-me", 2_000)) {
      await skipTypewriter();
      await widgetVisible("btn-do-it-for-me", 15_000);
      await click("btn-do-it-for-me");
      continue;
    }
    if (await tryRegistered("btn-continue", 10_000)) {
      await skipTypewriter();
      await widgetVisible("btn-continue", 15_000);
      await click("btn-continue");
      await page.waitForTimeout(500);
    }
  }
  const seed = await page.evaluate(() => window.__sft.state().seed ?? null);
  log(`tutorial complete (seed=${seed})`);

  // ── passive turns ─────────────────────────────────────────────────────────
  const snapshot = () =>
    page.evaluate(() => {
      const s = window.__sft.state();
      return {
        turn: s.turn,
        gameOver: s.gameOver,
        shown: s.adviser.shownMessageIds.length,
        t: performance.now(),
        active: window.__sft.currentScene().active,
        modals: window.__sft.modalStack().length,
        widgets: window.__sft
          .list()
          .filter((w) => w.visible && w.enabled)
          .map((w) => w.testId),
      };
    });
  /** Dismiss one blocker the way a player would; returns true if clicked. */
  const dismissOne = async (snap) => {
    if (snap.modals > 0) await skipTypewriter();
    const id =
      snap.widgets.find((w) => DISMISS_RE.test(w)) ??
      snap.widgets.find((w) => CHOICE_RE.test(w));
    if (!id) return false;
    await click(id);
    await page.waitForTimeout(150);
    return true;
  };

  const turns = [];
  // Clear anything left over from the tutorial before the first measured turn.
  phase.name = "pre-turn-1 settle";
  for (let i = 0; i < 40; i++) {
    const s = await snapshot();
    if (s.modals === 0 && s.widgets.includes("btn-end-turn")) break;
    if (!(await dismissOne(s))) await page.waitForTimeout(250);
  }
  await page.waitForTimeout(500);

  for (let n = 1; n <= TURNS; n++) {
    const before = await snapshot();
    const shownBefore = before.shown;
    const win0 = before.t;

    // 1. End Turn click → SimPlaybackScene active
    phase.name = `turn ${n}: End Turn click → SimPlaybackScene`;
    const tClick = await clickWhenReady("btn-end-turn", 60_000);
    let blockersAtEnd = 0;
    const simDeadline = Date.now() + 60_000;
    for (;;) {
      const s = await snapshot();
      if (s.active.includes("SimPlaybackScene")) break;
      if (s.gameOver) throw new Error(`game over unexpectedly at turn ${n}`);
      if (Date.now() > simDeadline)
        throw new PhaseTimeout(`timed out in phase "${phase.name}" (60 s)`);
      // e.g. an end-turn confirmation dialog: confirm it like a player would.
      if (await dismissOne(s)) blockersAtEnd++;
      else await page.waitForTimeout(50);
    }

    // 2. SimPlaybackScene → TurnReportScene
    phase.name = `turn ${n}: playback (SimPlaybackScene → TurnReportScene)`;
    await wf(
      () => window.__sft.currentScene().active.includes("TurnReportScene"),
      null,
      120_000,
    );

    // 3. Report open → dismiss (leave the report via the Galaxy Map nav tab)
    phase.name = `turn ${n}: dismiss TurnReport`;
    // The HUD nav tabs are not registered as __sft widgets, so invoke the
    // exact method their click handler calls.
    const tDismiss = await page.evaluate(() => {
      const t = performance.now();
      window.__SFT_GAME.scene
        .getScene("GameHUDScene")
        .switchContentScene("GalaxyMapScene");
      return t;
    });

    // 4. Dismiss → End Turn available again (dismissing blockers on the way)
    phase.name = `turn ${n}: dismiss → End Turn available`;
    const idleDeadline = Date.now() + 90_000;
    let tReady;
    for (;;) {
      const s = await snapshot();
      const idle =
        s.modals === 0 &&
        s.widgets.includes("btn-end-turn") &&
        !s.active.includes("TurnReportScene") &&
        !s.active.includes("SimPlaybackScene");
      if (idle) {
        // Require stability over one more sample so a modal about to open
        // (drained dialogue queue) is not missed.
        await page.waitForTimeout(150);
        const s2 = await snapshot();
        if (s2.modals === 0 && s2.widgets.includes("btn-end-turn")) {
          tReady = s.t;
          break;
        }
        continue;
      }
      if (s.gameOver) break;
      if (Date.now() > idleDeadline)
        throw new PhaseTimeout(
          `timed out in phase "${phase.name}" (90 s); scenes=${s.active.join(",")} modals=${JSON.stringify(await page.evaluate(() => window.__sft.modalStack()))} widgets=${s.widgets.join(",")}`,
        );
      if (!(await dismissOne(s))) await page.waitForTimeout(100);
    }
    const after = await snapshot();
    if (tReady === undefined) tReady = after.t;

    // Pull sampler data for this turn's window.
    const rec = await page.evaluate(() => window.__pace);
    const tSim = rec.scenes.find(
      (e) => e.t >= tClick && e.active.includes("SimPlaybackScene"),
    )?.t;
    const tReport = rec.scenes.find(
      (e) => e.t >= tClick && e.active.includes("TurnReportScene"),
    )?.t;
    if (tSim === undefined || tReport === undefined)
      throw new Error(`sampler missed scene transition on turn ${n}`);
    const modals = rec.modals.filter((e) => e.t >= win0 && e.t <= tReady + 25);
    const toasts = rec.toasts.filter(
      (e) => e.t >= tClick && e.t <= tReport + 25,
    );
    turns.push({
      n,
      gameTurn: before.turn,
      endTurnToSimMs: round(tSim - tClick),
      playbackMs: round(tReport - tSim),
      reportToDismissMs: round(tDismiss - tReport),
      dismissToReadyMs: round(tReady - tDismiss),
      totalCycleMs: round(tReady - tClick),
      blockingModals: modals.length + 1, // + the TurnReport itself
      blockingModalsExclReport: modals.length,
      modalKeys: modals.map((m) => m.key ?? "(anonymous)"),
      modalSummaries: modals.map((m) => m.sig),
      endTurnConfirmDialogs: blockersAtEnd,
      adviserMessages: after.shown - shownBefore,
      toasts: toasts.length,
    });
    log(`turn ${n} done: cycle ${round(tReady - tClick)} ms`);
    if (after.gameOver) {
      log("game ended early; stopping");
      break;
    }
  }

  return {
    label: LABEL,
    commit: spawnSync("git", ["rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
    }).stdout.trim(),
    date: new Date().toISOString(),
    viewport: VIEWPORT,
    machine: `${os.cpus()[0]?.model ?? "cpu"} x${os.cpus().length}, ${os.platform()} ${os.release()}, node ${process.version}`,
    browser: `chromium ${browserVersion}`,
    renderer,
    seed,
    pageErrors,
    turns,
  };
}

function summarise(result) {
  const phases = [
    ["endTurnToSimMs", "End Turn→Sim"],
    ["playbackMs", "Playback"],
    ["reportToDismissMs", "Report→dismiss"],
    ["dismissToReadyMs", "Dismiss→ready"],
    ["totalCycleMs", "Total cycle"],
  ];
  const stats = {};
  for (const [k] of phases) {
    const v = result.turns.map((t) => t[k]);
    stats[k] = { p50: pct(v, 50), p95: pct(v, 95), max: Math.max(...v) };
  }
  return { phases, stats };
}

function printTable(result, { phases, stats }) {
  const cols = [
    ["turn", (t) => t.n],
    ...phases.map(([k, h]) => [h, (t) => t[k]]),
    ["modals*", (t) => t.blockingModals],
    ["adviser", (t) => t.adviserMessages],
    ["toasts", (t) => t.toasts],
  ];
  const widths = cols.map(([h]) => Math.max(h.length, 8));
  const row = (cells) =>
    cells.map((c, i) => String(c).padStart(widths[i])).join("  ");
  console.log(`\nPace timing (${result.label}) — ms, ${result.renderer}`);
  console.log(row(cols.map(([h]) => h)));
  for (const t of result.turns) console.log(row(cols.map(([, f]) => f(t))));
  for (const p of ["p50", "p95"]) {
    console.log(row([p, ...phases.map(([k]) => stats[k][p]), "", "", ""]));
  }
  console.log("* blocking modals includes the TurnReport itself");
}

try {
  const result = await main();
  const sum = summarise(result);
  result.stats = sum.stats;
  printTable(result, sum);
  if (JSON_PATH) {
    fs.mkdirSync(path.dirname(path.resolve(JSON_PATH)), { recursive: true });
    fs.writeFileSync(JSON_PATH, JSON.stringify(result, null, 2) + "\n");
    log(`wrote ${JSON_PATH}`);
  }
  process.exit(0);
} catch (e) {
  console.error(
    `\npace-timing FAILED: ${e instanceof PhaseTimeout ? e.message : (e.stack ?? e)}`,
  );
  process.exit(1);
}
