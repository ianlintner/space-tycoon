import { test, expect } from "./fixtures/sft.ts";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";

/**
 * First-load byte budget. Measures the PRODUCTION build (vite preview), not
 * the unminified Vite dev server: in dev, Phaser alone is 4.9 MB unbundled and
 * raw TS modules add another 1.3 MB, which would mask the real app payload.
 * Empty browser context (no cache), every same-origin response counted once
 * before the title screen is actionable and through the first completed turn.
 * Blob: URLs decoded from fetched images are excluded (double counting).
 */
test.use({ video: "off" });

const PRE_NEW_GAME_LIMIT = 8 * 1024 * 1024;
const FIRST_TURN_LIMIT = 15 * 1024 * 1024;
const PORT = Number(process.env.SFT_BUDGET_PORT ?? 4179);
const BASE = `http://localhost:${PORT}`;
const ROOT = path.resolve(import.meta.dirname, "..");

type Download = { path: string; status: number; bytes: number };

let preview: ChildProcess | null = null;

async function startPreview(): Promise<void> {
  // Build once from the current checkout. The default Playwright webServer
  // may still be the dev server; this spec deliberately measures the real
  // production artifact the card's budget applies to.
  execFileSync("npx", ["vite", "build", "--outDir", "dist-budget"], {
    cwd: ROOT,
    stdio: "pipe",
    timeout: 300_000,
  });
  preview = spawn(
    "npx",
    [
      "vite",
      "preview",
      "--outDir",
      "dist-budget",
      "--port",
      String(PORT),
      "--strictPort",
    ],
    { cwd: ROOT, stdio: "ignore", detached: false },
  );
  for (let i = 0; i < 90; i++) {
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
  throw new Error("vite preview did not start for the load-budget spec");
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
  page,
  sft,
}) => {
  test.setTimeout(360_000);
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
});
