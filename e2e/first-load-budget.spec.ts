import { test, expect } from "./fixtures/sft.ts";

/**
 * First-load byte budget. Empty browser context (no cache) measures every
 * byte requested before the title screen is actionable, then through the
 * first completed turn. Counts response body bytes, not decoded blob URLs.
 */
test.use({ video: "off" });

const PRE_NEW_GAME_LIMIT = 8 * 1024 * 1024;
const FIRST_TURN_LIMIT = 15 * 1024 * 1024;

type Download = { path: string; status: number; bytes: number };

test("first-load budget: <=8 MB before New Game, <=15 MB after turn 1", async ({
  page,
  sft,
}) => {
  test.setTimeout(180_000);
  const downloads = new Map<string, Download>();

  page.on("response", async (response) => {
    const url = new URL(response.url());
    // Only same-origin bytes; ignore blob: URLs created from fetched images.
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) return;
    const path = url.pathname + url.search;
    let bytes = Number(response.headers()["content-length"] ?? 0);
    if (!bytes) {
      try {
        bytes = (await response.body()).byteLength;
      } catch {
        return;
      }
    }
    const prev = downloads.get(path);
    if (!prev || prev.bytes < bytes) {
      downloads.set(path, { path, status: response.status(), bytes });
    }
  });

  // Fixture already navigated with a warm page; reload in the same empty
  // context so the whole boot is counted.
  await page.reload();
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
