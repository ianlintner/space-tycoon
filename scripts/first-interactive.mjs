#!/usr/bin/env node
/**
 * First-interactive measurement for the ST-PACE chunk-split decision.
 *
 *   node scripts/first-interactive.mjs [--runs 3] [--label before|after] [--port 4191]
 *
 * Builds with the production subpath base, serves via vite preview and opens
 * the game at /space-tycoon/ in a fresh incognito browser context per run
 * (HTTP cache disabled), so each run is a cold-cache navigation. The signal
 * is the time from navigationStart until the Phaser canvas has been created
 * and two animation frames have painted (the earliest observable "menu is
 * interactive" point in a production build — __sft is DEV-only).
 */
import { chromium } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const RUNS = Number(opt("runs", "3"));
const LABEL = opt("label", "before");
const PORT = Number(opt("port", "4191"));
const BASE = `http://127.0.0.1:${PORT}/space-tycoon/`;

const outDir = `dist-fi-${LABEL}`;
const build = spawnSync(
  "npx",
  [
    "vite",
    "build",
    "--base=/space-tycoon/",
    "--outDir",
    outDir,
    "--emptyOutDir",
  ],
  { stdio: "pipe", encoding: "utf8" },
);
if (build.status !== 0) {
  console.error(build.stdout, build.stderr);
  process.exit(1);
}
const chunkLines = build.stdout
  .split("\n")
  .filter((l) => l.includes("dist") && l.includes(".js"));
console.log(`[fi] build chunks (${LABEL}):\n${chunkLines.join("\n")}`);

// Wait for the port to be free before binding the preview.
const server = spawn(
  "npx",
  [
    "vite",
    "preview",
    "--base=/space-tycoon/",
    "--outDir",
    outDir,
    "--port",
    String(PORT),
    "--strictPort",
    "--host",
    "127.0.0.1",
  ],
  { stdio: "ignore", detached: true },
);
const kill = () => {
  try {
    process.kill(-server.pid);
  } catch {
    /* gone */
  }
};
process.on("exit", kill);
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(BASE)).ok) break;
  } catch {
    /* not up */
  }
  if (i === 99) throw new Error("preview did not start");
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await chromium.launch(
  process.env.PACE_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PACE_CHROMIUM_EXECUTABLE }
    : {},
);
try {
  const samples = [];
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const cdp = await ctx.newCDPSession(await ctx.newPage());
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    const page = (await ctx.pages())[0];
    const t0 = Date.now();
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("canvas", { timeout: 60_000 });
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          let n = 0;
          const frame = () =>
            ++n >= 2 ? resolve(true) : requestAnimationFrame(frame);
          requestAnimationFrame(frame);
        }),
    );
    const ms = Date.now() - t0;
    samples.push(ms);
    console.log(`[fi] ${LABEL} run ${i + 1}: ${ms} ms`);
    await ctx.close();
  }
  const sorted = [...samples].sort((a, b) => a - b);
  console.log(
    `[fi] ${LABEL}: runs=${JSON.stringify(samples)} median=${sorted[Math.floor(sorted.length / 2)]} min=${sorted[0]} max=${sorted.at(-1)}`,
  );
} finally {
  await browser.close();
  kill();
}
