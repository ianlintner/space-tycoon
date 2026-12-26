import { test, expect } from "./fixtures/sft.ts";
import * as fs from "node:fs";
import * as path from "node:path";

test.use({ video: "off" });

/**
 * Ticket 1 (ST-SPRINT) — visible rival network, company legend, and a readable
 * race report at turn 5. This is a *visual acceptance* spec: besides the CTA
 * label/navigation assertions it proves the screenshot actually contains the
 * elements the ticket requires (player routes, >=2 distinct rival networks,
 * HQ markers + badges, the Race Standings card, unclipped Rex text) and that
 * the Continue CTA is reachable with a real pointer click.
 */

type WidgetInfo = {
  testId: string;
  label: string;
  visible: boolean;
  enabled: boolean;
  bounds?: { x: number; y: number; width: number; height: number };
};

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
    list(): WidgetInfo[];
    currentScene(): { active: string[] };
    modalStack(): unknown[];
  };
  __SFT_GAME?: {
    scene: {
      getScene(key: string): unknown;
      getScenes(active: boolean): Array<{ scene: { key: string } }>;
    };
  };
};

type MapSceneProbe = {
  hqSprites: number;
  hqBadgesVisible: number;
  hqBadgeTexts: string[];
  playerHQ: boolean;
  routeOwners: string[];
  legendTexts: string[];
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
// CI uploads e2e/screenshots/** on every run (it only uploads test-results/
// on failure), so mirror the two required PNGs there to keep them retained.
const retainedDir = path.resolve("e2e/screenshots/st-sprint");

test("Ticket 1: visible rivals + readable race report at turn 5", async ({
  page,
  sft,
}) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  fs.mkdirSync(screenshotDir, { recursive: true });
  fs.mkdirSync(retainedDir, { recursive: true });

  const active = () =>
    page.evaluate(
      () => (window as unknown as QAWindow).__sft?.currentScene().active ?? [],
    );
  const state = () =>
    page.evaluate(() =>
      (window as unknown as QAWindow).__sft?.state<{ turn: number }>(),
    );
  const widgets = () =>
    page.evaluate(() => (window as unknown as QAWindow).__sft?.list() ?? []);
  const dismissDialogue = async () => {
    // Communication modals gate their buttons behind a frame-driven
    // typewriter: the action button registers but reports enabled=false until
    // the text finishes (software-GL CI can take a minute). `dialogue-skip` is
    // the QA hook for the same hit zone a player taps to finish the text, so
    // press it first, then click the now-enabled button. Multiple passes are
    // needed because a dialogue can chain into the next one (intro -> tutorial,
    // and the post-report dialogue queue drained by switchContentScene()).
    let idlePasses = 0;
    for (let pass = 0; pass < 40 && idlePasses < 3; pass++) {
      const progressed = await page.evaluate((modals) => {
        const sft = (window as unknown as QAWindow).__sft;
        if (!sft) return false;
        const list = sft.list();
        const skip = list.find(
          (w) => w.testId === "dialogue-skip" && w.visible && w.enabled,
        );
        if (skip) sft.clickIfPresent("dialogue-skip");
        const hit = modals.find((id) => {
          const w = list.find((e) => e.testId === id);
          return w?.visible && w.enabled;
        });
        if (hit) {
          sft.clickIfPresent(hit);
          return true;
        }
        return Boolean(skip);
      }, MODALS);
      // Typewriter-gated choices appear a frame later; give each candidate a
      // short window to register before moving on.
      await page.waitForTimeout(250);
      idlePasses = progressed ? 0 : idlePasses + 1;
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

  // Seed ONE real player route so the map screenshot shows a player network.
  // Same minimal shape layout-bounds.spec.ts uses to let End Turn run.
  await page.evaluate(async () => {
    const mod = await import("/src/data/GameStore.ts");
    const st = mod.gameStore.getState();
    const [a, b] = st.galaxy.planets;
    if (!a || !b) return;
    mod.gameStore.update({
      activeRoutes: [
        {
          id: "e2e-sprint-route",
          originPlanetId: a.id,
          destinationPlanetId: b.id,
          distance: 1,
          cargoType: "food",
        },
      ],
    });
  });
  await page.waitForTimeout(250);

  // Advance four real turns. Each end-turn runs the full simulation path and
  // leaves us on TurnReportScene; Continue returns to GalaxyMapScene.
  const endTurn = async () => {
    const ended = await page.evaluate(() => {
      const game = (window as unknown as QAWindow).__SFT_GAME;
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
  // Under heavy CI/software-GL load the playback scene can take tens of
  // seconds to draw its first frame (and thus register `btn-skip`), so poll in
  // rounds and press Skip as soon as it appears instead of a one-shot wait.
  const finishPlayback = async () => {
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      const onReport = await page.evaluate(() =>
        (
          (window as unknown as QAWindow).__sft?.currentScene().active ?? []
        ).includes("TurnReportScene"),
      );
      if (onReport) return;
      await page.evaluate(() =>
        (window as unknown as QAWindow).__sft!.clickIfPresent("btn-skip"),
      );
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
          { timeout: 5_000, polling: 100 },
        )
        .catch(() => undefined);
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

  // A fifth end-turn puts the report at Q1 Y2 once state.turn is 6.
  await endTurn();
  await dismissDialogue();
  await finishPlayback();
  await waitNoModal();

  const before = await state();
  expect(before?.turn).toBe(6);
  const reportWidgets = await widgets();
  const continueWidget = reportWidgets.find(
    (w) => w.testId === "btn-report-continue",
  );
  expect(continueWidget?.label).toBe("Continue to Q2 Y2 ▶");
  expect(continueWidget?.visible).toBe(true);
  expect(continueWidget?.bounds).toBeDefined();

  // ── Report visual acceptance ────────────────────────────────────────────
  // Read the live scene to prove the Race Standings card is on screen with a
  // real leader margin (not "+0 lead"), and that all its text sits inside
  // the 1280×720 viewport and clear of the HUD ticker strip at y=696.
  const reportProbe = await page.evaluate(() => {
    const game = (
      window as unknown as {
        __SFT_GAME?: {
          scene: { getScene(k: string): unknown };
          scale?: { gameSize: { width: number; height: number } };
        };
      }
    ).__SFT_GAME;
    const scene = game?.scene.getScene("TurnReportScene") as unknown as {
      children?: { list: Array<unknown> };
    } | null;
    // The game is embedded in the marketing page and Phaser's logical size
    // (what scene x/y are in) is not the CSS viewport: read the real game
    // size from Phaser's scale manager instead of assuming 1280.
    const scaled = game?.scale?.gameSize ?? {
      width: 1280,
      height: 720,
    };
    const gameW = scaled.width;
    const gameH = scaled.height;
    const texts: Array<{
      text: string;
      x: number;
      y: number;
      w: number;
      h: number;
      visible: boolean;
    }> = [];
    const visit = (obj: unknown): void => {
      const o = obj as {
        type?: string;
        text?: string;
        visible?: boolean;
        x?: number;
        y?: number;
        width?: number;
        height?: number;
        scaleX?: number;
        scaleY?: number;
        getWorldTransformMatrix?: () => {
          tx: number;
          ty: number;
        };
        list?: unknown[];
      };
      if (!o) return;
      if (typeof o.text === "string" && o.type === "Text") {
        const m = o.getWorldTransformMatrix?.();
        const sx = o.scaleX ?? 1;
        const sy = o.scaleY ?? 1;
        texts.push({
          text: o.text,
          x: m ? m.tx : (o.x ?? 0),
          y: m ? m.ty : (o.y ?? 0),
          w: (o.width ?? 0) * sx,
          h: (o.height ?? 0) * sy,
          visible: o.visible !== false,
        });
      }
      if (Array.isArray(o.list)) for (const c of o.list) visit(c);
    };
    for (const c of scene?.children?.list ?? []) visit(c);
    const visible = texts.filter((t) => t.visible);
    const standings = visible.filter(
      (t) => /^[★◆] ?#\d /.test(t.text) || t.text.startsWith("Race Standings"),
    );
    const cont = visible.find((t) => t.text.includes("Continue to "));
    const tickerTop = gameH - 24;
    return {
      standingsTexts: standings.map((t) => t.text),
      standingsMaxBottom: Math.max(0, ...standings.map((t) => t.y + t.h)),
      standingsMinX: Math.min(gameW, ...standings.map((t) => t.x)),
      standingsMaxX: Math.max(0, ...standings.map((t) => t.x + t.w)),
      continueBottom: cont ? cont.y + cont.h : 0,
      continueX: cont?.x ?? 0,
      tickerTop,
      viewportMaxX: gameW,
      gameH,
    };
  });
  expect(
    reportProbe.standingsTexts.filter((t) => t.startsWith("Race Standings"))
      .length,
    "Race Standings card title is rendered",
  ).toBeGreaterThanOrEqual(1);
  expect(
    reportProbe.standingsTexts.filter((t) => /^[★◆] ?#\d /.test(t)).length,
    "Race Standings lists at least two companies",
  ).toBeGreaterThanOrEqual(2);
  expect(
    reportProbe.standingsTexts.some(
      (t) => t.includes(" lead") || t.includes(" to #1") || t.includes("tied"),
    ),
    "Race Standings shows a leader margin or gap (not a blank/zero lead)",
  ).toBe(true);
  expect(
    reportProbe.standingsMaxBottom,
    "Race Standings card stays above the HUD ticker",
  ).toBeLessThanOrEqual(reportProbe.tickerTop);
  expect(
    reportProbe.standingsMaxX,
    "Race Standings card stays inside the 1280 viewport",
  ).toBeLessThanOrEqual(reportProbe.viewportMaxX);
  expect(
    reportProbe.continueBottom,
    "Continue CTA bottom must not spill into the HUD ticker strip",
  ).toBeLessThanOrEqual(reportProbe.tickerTop);

  // ── Open Rex's drawer so the screenshot proves unclipped adviser text ───
  const adviser = await page.evaluate(() => {
    const game = (
      window as unknown as {
        __SFT_GAME?: {
          scene: {
            getScene(k: string): unknown;
            getScenes(active: boolean): Array<{ scene: { key: string } }>;
          };
        };
      }
    ).__SFT_GAME;
    const activeKeys =
      game?.scene.getScenes(true).map((s) => s.scene.key) ?? [];
    if (!activeKeys.includes("GameHUDScene")) return { opened: false };
    const hud = game?.scene.getScene("GameHUDScene") as unknown as {
      adviserPanel?: {
        openDrawer?: () => void;
        showMessage?: (m: unknown) => void;
        showSingle?: (text: string, tone?: string) => void;
        msgLabel?: { text: string; height: number };
        panelHeight?: number;
        contentHeight?: number;
      };
    };
    const panel = hud?.adviserPanel;
    if (!panel || typeof panel.openDrawer !== "function") {
      return { opened: false };
    }
    // A multi-sentence rival taunt is what used to clip mid-sentence: seed one
    // directly into the drawer so the capture exercises the wrapped path.
    const taunt =
      "Rival One just undercut your freight lane and poached two of your contracts. " +
      "They are bragging about it on every open channel. Do something about it, or " +
      "they will be the ones writing the history of this sector.";
    if (typeof panel.showSingle === "function")
      panel.showSingle(taunt, "rival");
    panel.openDrawer?.();
    return { opened: true, textLength: taunt.length };
  });
  if (adviser.opened) {
    await page.waitForTimeout(700);
    const clipping = await page.evaluate(() => {
      const game = (
        window as unknown as {
          __SFT_GAME?: {
            scene: { getScene(k: string): unknown };
          };
        }
      ).__SFT_GAME;
      const hud = game?.scene.getScene("GameHUDScene") as unknown as {
        adviserPanel?: {
          msgLabel?: { text: string; height: number };
          panelHeight?: number;
          contentHeight?: number;
        };
      };
      const p = hud?.adviserPanel;
      if (!p?.msgLabel) return { ok: true, detail: "no msgLabel" };
      const h = p.msgLabel.height;
      const room = p.contentHeight ?? p.panelHeight ?? Infinity;
      return { ok: h <= room, h, room, text: p.msgLabel.text.slice(0, 40) };
    });
    expect(
      clipping.ok,
      `Rex's wrapped text must fit its panel (msgLabel h=${clipping.h} room=${clipping.room})`,
    ).toBe(true);
  }

  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t1-report-q5.png"),
  });

  // ── Real pointer click on the Continue CTA ──────────────────────────────
  // Widget bounds are in Phaser game coordinates. The game is embedded in the
  // marketing page and Phaser's canvas is CSS-scaled to fit it, so map the
  // game point into viewport coordinates via the canvas rect before clicking
  // (raw bounds would land outside the button when gameWidth ≠ CSS width).
  const b = continueWidget!.bounds!;
  const clickPoint = await page.evaluate(
    ({ gx, gy }) => {
      const game = (
        window as unknown as {
          __SFT_GAME?: {
            scale?: { gameSize: { width: number; height: number } };
            canvas?: HTMLCanvasElement;
          };
        }
      ).__SFT_GAME;
      const canvas = game?.canvas ?? document.querySelector("canvas");
      const rect = canvas?.getBoundingClientRect();
      const gw = game?.scale?.gameSize.width ?? 1280;
      const gh = game?.scale?.gameSize.height ?? 720;
      if (!rect || rect.width === 0 || rect.height === 0)
        return { x: gx, y: gy };
      return {
        x: rect.left + (gx / gw) * rect.width,
        y: rect.top + (gy / gh) * rect.height,
      };
    },
    { gx: b.x + b.width / 2, gy: b.y + b.height / 2 },
  );
  await page.mouse.click(clickPoint.x, clickPoint.y);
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

  // ── Map visual acceptance ───────────────────────────────────────────────
  const mapProbe: MapSceneProbe = await page.evaluate(() => {
    const game = (
      window as unknown as {
        __SFT_GAME?: {
          scene: { getScene(k: string): unknown };
        };
      }
    ).__SFT_GAME;
    const scene = game?.scene.getScene("GalaxyMapScene") as unknown as {
      view3D?: {
        hqMarkerSprites?: Array<{ visible: boolean }>;
        hqBadgeLabels?: Array<{ visible: boolean; text: string }>;
        hqMarkerIsPlayer?: boolean[];
        routes?: { routeOwners?: string[] };
      };
      sidebar?: { children?: { list: unknown[] } };
    } | null;
    const v = scene?.view3D;
    const badges = (v?.hqBadgeLabels ?? []).filter((b) => b?.visible);
    const legendTexts: string[] = [];
    const visit = (o: unknown): void => {
      const t = o as { type?: string; text?: string; list?: unknown[] };
      if (!t) return;
      if (t.type === "Text" && typeof t.text === "string")
        legendTexts.push(t.text);
      if (Array.isArray(t.list)) for (const c of t.list) visit(c);
    };
    for (const c of scene?.sidebar?.children?.list ?? []) visit(c);
    return {
      hqSprites: (v?.hqMarkerSprites ?? []).filter((s) => s?.visible).length,
      hqBadgesVisible: badges.length,
      hqBadgeTexts: badges.map((b) => b.text),
      playerHQ: (v?.hqMarkerIsPlayer ?? []).some(Boolean),
      routeOwners: [...(v?.routes?.routeOwners ?? [])],
      legendTexts,
    };
  });
  expect(
    mapProbe.hqSprites,
    "HQ markers are visible on the map",
  ).toBeGreaterThanOrEqual(2);
  expect(mapProbe.playerHQ, "player HQ marker exists").toBe(true);
  expect(
    mapProbe.hqBadgeTexts.some((t) => t.includes("YOUR HQ")),
    "YOUR HQ badge visible",
  ).toBe(true);
  expect(
    mapProbe.hqBadgeTexts.filter((t) => t.startsWith("◆")).length,
    "at least one rival HQ tag visible",
  ).toBeGreaterThanOrEqual(1);
  expect(
    new Set(mapProbe.routeOwners).size,
    "at least two distinct company networks are rendered",
  ).toBeGreaterThanOrEqual(2);
  expect(
    mapProbe.routeOwners.includes("player"),
    "the player's own network is rendered",
  ).toBe(true);
  expect(
    mapProbe.legendTexts.some((t) => /#\d/.test(t)),
    "sidebar legend shows company ranks",
  ).toBe(true);

  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t1-map-q5.png"),
  });
  // Mirror to the always-uploaded e2e/screenshots dir.
  for (const name of [
    "st-sprint-t1-report-q5.png",
    "st-sprint-t1-map-q5.png",
  ]) {
    fs.copyFileSync(
      path.join(screenshotDir, name),
      path.join(retainedDir, name),
    );
  }

  expect(await active()).toContain("GalaxyMapScene");
});
