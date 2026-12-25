import { test, expect } from "@playwright/test";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { SftDriver } from "./fixtures/SftDriver.ts";

/**
 * First-load byte budget. Measures the PRODUCTION build (vite preview), not
 * the unminified Vite dev server: in dev, Phaser alone is 4.9 MB unbundled and
 * raw TS modules add another 1.3 MB, which would mask the real app payload.
 *
 * This spec deliberately does NOT use the shared `sft` fixture: that fixture
 * navigates to the dev server first, which warms the browser cache for public
 * asset URLs shared by dev and prod (/portraits/**, /video/**). The budget
 * requires an EMPTY cache, so we own a fresh browser context and driver here.
 *
 * Every same-origin preview response is counted once, before the title screen
 * is actionable and through the first completed turn. Blob: URLs decoded from
 * fetched images are excluded (they would double-count every image).
 */
test.use({ video: "off" });

const PRE_NEW_GAME_LIMIT = 8 * 1024 * 1024;
const FIRST_TURN_LIMIT = 15 * 1024 * 1024;
const PORT = Number(process.env.SFT_BUDGET_PORT ?? 4179);
if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  throw new Error(`SFT_BUDGET_PORT must be a valid TCP port, got ${PORT}`);
}
const BASE = `http://localhost:${PORT}`;
// import.meta.dirname is Node 20+; the repo requires Node 22.
const ROOT = path.resolve(import.meta.dirname, "..");

type Download = { path: string; status: number; bytes: number };

let preview: ChildProcess | null = null;
let previewStderr = "";

async function startPreview(): Promise<void> {
  // Build from the current checkout into an isolated output dir. The main
  // Playwright webServer may still be the dev server; this spec measures the
  // real production artifact the card's budget applies to.
  try {
    execFileSync(
      "npx",
      ["vite", "build", "--outDir", "dist-budget", "--emptyOutDir"],
      { cwd: ROOT, stdio: "pipe", timeout: 300_000 },
    );
  } catch (err) {
    const failure = err as { stdout?: Buffer; stderr?: Buffer };
    throw new Error(
      `vite build failed for the load-budget spec:\n${failure.stdout ?? ""}${failure.stderr ?? ""}`,
    );
  }

  // Spawn the vite binary directly instead of `npx vite`: npx is a wrapper
  // process and killing it can orphan the real preview server (strictPort
  // then breaks retries). Capture stderr so startup failures are diagnosable.
  preview = spawn(
    path.join(ROOT, "node_modules/.bin/vite"),
    [
      "preview",
      "--outDir",
      "dist-budget",
      "--port",
      String(PORT),
      "--strictPort",
    ],
    { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] },
  );
  preview.stderr?.on("data", (chunk: Buffer) => {
    previewStderr += chunk.toString();
  });
  preview.on("error", (err) => {
    previewStderr += `\npreview spawn error: ${err.message}`;
  });

  for (let i = 0; i < 90; i++) {
    if (preview.exitCode !== null) {
      throw new Error(
        `vite preview exited (${preview.exitCode}) before becoming ready:\n${previewStderr}`,
      );
    }
    try {
      const response = await fetch(`${BASE}/?debug=1`);
      if (response.ok) {
        await response.arrayBuffer();
        return;
      }
    } catch {
      // preview not up yet
    }
    await sleep(500);
  }
  throw new Error(
    `vite preview did not start on port ${PORT}:\n${previewStderr}`,
  );
}

test.beforeAll(async ({}, testInfo) => {
  // Building from scratch can exceed the 60 s default hook timeout on CI.
  testInfo.setTimeout(360_000);
  await startPreview();
});

test.afterAll(async () => {
  preview?.kill("SIGTERM");
  preview = null;
});

test("first-load budget: <=8 MB before New Game, <=15 MB after turn 1", async ({
  browser,
}) => {
  test.setTimeout(360_000);
  // Brand-new context: no previous dev-server navigation, no warmed cache.
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const downloads = new Map<string, Download>();

  page.on("response", async (response) => {
    const url = new URL(response.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) return;
    if (url.port !== String(PORT)) return;
    const key = url.pathname + url.search;
    let bytes = Number(response.headers()["content-length"] ?? 0);
    if (!bytes) {
      try {
        bytes = (await response.body()).byteLength;
      } catch {
        return;
      }
    }
    const prev = downloads.get(key);
    if (!prev || prev.bytes < bytes) {
      downloads.set(key, { path: key, status: response.status(), bytes });
    }
  });

  await page.goto(`${BASE}/?debug=1`);
  expect(
    page.url(),
    "budget spec must run against the production preview, not the dev server",
  ).toContain(`:${PORT}/`);
  const sft = new SftDriver(page);
  await sft.ready();
  await page.waitForFunction(
    () =>
      (window as unknown as { __sft?: { list(): { testId: string }[] } }).__sft
        ?.list()
        .some((w) => w.testId === "btn-new-game") ?? false,
    undefined,
    { timeout: 60_000 },
  );

  const total = () =>
    [...downloads.values()].reduce((sum, d) => sum + d.bytes, 0);
  const before = total();
  // A dev-server page would fetch unbundled modules; none belong in the
  // production budget. Fail loudly instead of silently measuring the wrong
  // artifact (the CI finding on 2cab46b).
  expect(
    [...downloads.values()]
      .filter((d) => /^\/(?:@vite|src|node_modules\/\.vite)\//.test(d.path))
      .map((d) => d.path),
    "production budget must not include Vite dev-server modules",
  ).toEqual([]);

  const fmt = (d: Download) =>
    `${String(d.bytes).padStart(9)}  ${d.status}  ${d.path}`;
  console.log(
    `First-load bytes before New Game: ${before} (${(before / 1048576).toFixed(2)} MB)\n` +
      [...downloads.values()]
        .sort((a, b) => b.bytes - a.bytes)
        .map(fmt)
        .join("\n"),
  );
  expect(
    before,
    `first load must be <= ${PRE_NEW_GAME_LIMIT} bytes before New Game`,
  ).toBeLessThanOrEqual(PRE_NEW_GAME_LIMIT);

  await sft.actions.newGame(1337);
  await sft.actions.endTurn();
  await page.waitForTimeout(2_000);

  const afterTurn = total();
  console.log(
    `Bytes through end of first turn: ${afterTurn} (${(afterTurn / 1048576).toFixed(2)} MB)\n` +
      [...downloads.values()]
        .sort((a, b) => b.bytes - a.bytes)
        .map(fmt)
        .join("\n"),
  );
  expect(
    afterTurn,
    `first turn must be <= ${FIRST_TURN_LIMIT} bytes`,
  ).toBeLessThanOrEqual(FIRST_TURN_LIMIT);

  await context.close();
});
