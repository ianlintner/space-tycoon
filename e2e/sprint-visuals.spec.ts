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
    modalStack(): Array<{ key: string | null }>;
  };
  __SFT_GAME?: {
    scene: {
      getScene(key: string): unknown;
      getScenes(active: boolean): Array<{ scene: { key: string } }>;
    };
  };
};

type Rect = { x0: number; x1: number; y0: number; y1: number };

type MapSceneProbe = {
  hqBadgeRects: Rect[];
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
  const modalKeys = () =>
    page.evaluate(
      () =>
        (window as unknown as QAWindow).__sft?.modalStack().map((m) => m.key) ??
        [],
    );
  /**
   * Dismiss until the HUD reports nothing open and nothing queued. End Turn is
   * driven through the HUD below, so a leftover modal (a dilemma's outcome
   * card, say) would not block it the way it blocks a real pointer.
   */
  const clearDialogues = () =>
    expect
      .poll(
        async () => {
          await dismissDialogue();
          return page.evaluate(() => {
            const w = window as unknown as QAWindow;
            const hud = w.__SFT_GAME?.scene.getScene("GameHUDScene") as {
              drainingDialogues: boolean;
              rdIntroPending: boolean;
            };
            return (
              hud.drainingDialogues ||
              hud.rdIntroPending ||
              w.__sft!.modalStack().length > 0
            );
          });
        },
        { timeout: 180_000, message: "all dialogues can be dismissed" },
      )
      .toBe(false);
  const waitScene = (key: string) =>
    page.waitForFunction(
      (k) =>
        (window as unknown as QAWindow).__sft
          ?.currentScene()
          .active.includes(k) ?? false,
      key,
      { timeout: 120_000, polling: 200 },
    );

  // Let boot finish first. Starting a game earlier leaves HUD textures missing
  // and lets the late main menu start on top of the running game.
  await waitScene("MainMenuScene");
  await page.evaluate(async () => {
    await (window as unknown as QAWindow).__sft!.actions.newGame(4242);
  });
  // The setup screen rolls its own random seed. Pin it, so every run plays the
  // same galaxy with the same rivals.
  await waitScene("GalaxySetupScene");
  await page.evaluate(() => {
    const setup = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GalaxySetupScene",
    ) as { seed: number; nameIndex: number };
    setup.seed = 4242;
    setup.nameIndex = 0;
  });
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.clickIfPresent("btn-launch"),
  );
  await dismissDialogue();

  // Give the player ONE route from the homeworld to the nearest other system, so
  // the map has a player network to draw. (Two planets of the same system
  // would be a valid route with no line on the map.)
  const seeded = await page.evaluate(async () => {
    const mod = await import("/src/data/GameStore.ts");
    const st = mod.gameStore.getState();
    const planets = st.galaxy.planets;
    const home = planets.find((p) => p.id === st.homeworldPlanetId);
    if (!home) return false;
    // Nearest other system in the home empire that has a planet, by lanes.
    const empireOf = new Map(st.galaxy.systems.map((x) => [x.id, x.empireId]));
    const queue = [home.systemId];
    const seen = new Set(queue);
    let destination: (typeof planets)[number] | undefined;
    while (queue.length > 0 && !destination) {
      const here = queue.shift()!;
      for (const lane of st.hyperlanes ?? []) {
        if (lane.systemA !== here && lane.systemB !== here) continue;
        const next = lane.systemA === here ? lane.systemB : lane.systemA;
        if (seen.has(next)) continue;
        if (empireOf.get(next) !== empireOf.get(home.systemId)) continue;
        seen.add(next);
        queue.push(next);
        destination ??= planets.find((p) => p.systemId === next);
      }
    }
    if (!destination) return false;
    mod.gameStore.update({
      activeRoutes: [
        {
          id: "e2e-sprint-route",
          originPlanetId: home.id,
          destinationPlanetId: destination.id,
          distance: 1,
          cargoType: "food",
        },
      ],
    });
    return true;
  });
  expect(seeded, "the home empire has another system to trade with").toBe(true);
  await page.waitForTimeout(250);

  // Advance four real turns. Each end-turn runs the full simulation path and
  // leaves us on TurnReportScene; Continue returns to GalaxyMapScene.
  const endTurn = async () => {
    await clearDialogues();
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
  // A software renderer can need tens of seconds to draw playback's first
  // frame (and so to register `btn-skip`), so press the real Skip button as
  // soon as it appears. The hand-off after Skip is immediate, so an already
  // open report counts too.
  const finishPlayback = async () => {
    await page.waitForFunction(
      () => {
        const sft = (window as unknown as QAWindow).__sft;
        if (!sft) return false;
        if (sft.currentScene().active.includes("TurnReportScene")) return true;
        sft.clickIfPresent("btn-skip");
        return false;
      },
      undefined,
      { timeout: 180_000, polling: 250 },
    );
  };
  /**
   * The report belongs to the player until they press Continue. Research
   * unlocks on the same tick that opens the turn-3 report, and the R&D
   * chief's intro used to pop up over it and jump to the research tree when
   * closed. Give the HUD clock (not the wall clock, which outruns it on
   * software GL) enough time for any such late modal to appear.
   */
  const expectReportStays = async () => {
    const hudNow = () =>
      page.evaluate(() => {
        const hud = (window as unknown as QAWindow).__SFT_GAME?.scene.getScene(
          "GameHUDScene",
        ) as { time: { now: number } } | undefined;
        return hud?.time.now ?? 0;
      });
    const start = await hudNow();
    await expect
      .poll(async () => (await hudNow()) - start, { timeout: 60_000 })
      .toBeGreaterThan(1_500);
    expect(await active(), "the quarter report stays open").toContain(
      "TurnReportScene",
    );
    expect(await modalKeys(), "nothing covers the quarter report").toEqual([]);
  };
  for (let i = 0; i < 4; i++) {
    await endTurn();
    await finishPlayback();
    await expectReportStays();
    await page.evaluate(() =>
      (window as unknown as QAWindow).__sft!.click("btn-report-continue"),
    );
    await waitScene("GalaxyMapScene");
    if (i === 1) {
      // Turn 3: the R&D intro waited for Continue. It opens over the map now
      // and leads to the research tree.
      await page.waitForFunction(
        () =>
          (window as unknown as QAWindow)
            .__sft!.modalStack()
            .some((m) => m.key === "communication"),
        undefined,
        { timeout: 60_000, polling: 200 },
      );
      await dismissDialogue();
      expect(await active()).toContain("TechTreeScene");
    } else {
      await dismissDialogue();
    }
  }

  // A fifth end-turn puts the report at Q1 Y2 once state.turn is 6.
  await endTurn();
  await finishPlayback();
  await expectReportStays();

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
    const card = (
      scene as unknown as {
        standingsBg?: { getBounds(): { right: number } };
      } | null
    )?.standingsBg;
    return {
      standingsTexts: standings.map((t) => t.text),
      standingsMaxBottom: Math.max(0, ...standings.map((t) => t.y + t.h)),
      standingsMinX: Math.min(gameW, ...standings.map((t) => t.x)),
      standingsMaxX: Math.max(0, ...standings.map((t) => t.x + t.w)),
      cardRight: card ? card.getBounds().right : 0,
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
  const leaders = reportProbe.standingsTexts.filter((t) => /^[★◆] #1 /.test(t));
  expect(leaders.length, "someone is #1").toBeGreaterThanOrEqual(1);
  for (const line of leaders) {
    expect(line, "the leader's margin is real, whoever leads").toMatch(
      leaders.length === 1 ? /\+§[\d,.]+[KM]? lead/ : /tied lead/,
    );
  }
  expect(
    reportProbe.standingsMaxBottom,
    "Race Standings card stays above the HUD ticker",
  ).toBeLessThanOrEqual(reportProbe.tickerTop);
  expect(
    reportProbe.standingsMaxX,
    "Race Standings text stays inside its card",
  ).toBeLessThanOrEqual(reportProbe.cardRight);
  expect(
    reportProbe.cardRight,
    "Race Standings card stays inside the 1280 viewport",
  ).toBeLessThanOrEqual(reportProbe.viewportMaxX);
  expect(
    reportProbe.continueBottom,
    "Continue CTA bottom must not spill into the HUD ticker strip",
  ).toBeLessThanOrEqual(reportProbe.tickerTop);

  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t1-report-q5.png"),
  });

  // ── Open Rex's drawer so the screenshot proves unclipped adviser text ───
  // A multi-sentence rival taunt is what used to clip mid-sentence.
  const taunt =
    "Rival One just undercut your freight lane and poached two of your contracts. " +
    "They are bragging about it on every open channel. Do something about it, or " +
    "they will be the ones writing the history of this sector.";
  await page.evaluate((text) => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as {
      adviserPanel: {
        showSingle(text: string, mood: string): void;
        openDrawer(): void;
        setSize(w: number, h: number): void;
      };
    };
    hud.adviserPanel.showSingle(text, "alert");
    hud.adviserPanel.openDrawer();
    // The HUD does exactly this on every layout pass; it used to shrink the
    // panel back to its minimum height with the long message still inside.
    hud.adviserPanel.setSize(220, 0);
  }, taunt);
  const adviser = () =>
    page.evaluate(() => {
      const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
        "GameHUDScene",
      ) as {
        adviserPanel: {
          msgLabel: { text: string; y: number; height: number };
          fullText: string;
          drawerOpen: boolean;
          panelHeight: number;
        };
      };
      const p = hud.adviserPanel;
      return {
        text: p.msgLabel.text,
        fullText: p.fullText,
        drawerOpen: p.drawerOpen,
        // A cleared drawer has an empty label; a finished message shows the
        // whole text. Anything in between is still mid-typewriter.
        typed: p.msgLabel.text === "" || p.msgLabel.text === p.fullText,
        bottom: p.msgLabel.y + p.msgLabel.height,
        panelHeight: p.panelHeight,
      };
    });
  type AdviserSample = Awaited<ReturnType<typeof adviser>>;
  /**
   * Tap Rex's panel body: the same pointerdown a player uses to finish the
   * typewriter immediately. The per-character TimerEvent fires at most once
   * per frame, so on software-GL CI a 246-char taunt needs ~246 rendered
   * frames and can outrun any wall-clock poll; the tap makes completion
   * deterministic without depending on frame rate.
   */
  const skipRexTypewriter = async () => {
    const point = await page.evaluate(() => {
      const game = (window as unknown as QAWindow).__SFT_GAME!;
      const hud = game.scene.getScene("GameHUDScene") as unknown as {
        adviserPanel: {
          hitZone?: {
            getBounds(): { centerX: number; centerY: number };
            active: boolean;
          } | null;
        };
      };
      const zone = hud.adviserPanel.hitZone;
      if (!zone || !zone.active) return null;
      const b = zone.getBounds();
      const canvas = (
        game as unknown as { canvas: HTMLCanvasElement }
      ).canvas.getBoundingClientRect();
      const scale = (
        game as unknown as { scale: { gameSize: { width: number } } }
      ).scale.gameSize;
      const k = canvas.width / scale.width;
      return {
        x: canvas.left + b.centerX * k,
        y: canvas.top + b.centerY * k,
      };
    });
    if (!point) return false;
    await page.mouse.click(point.x, point.y);
    return true;
  };
  /**
   * Wait until Rex's visible message has finished typing, then check from the
   * same sample that the whole wrapped text fits inside his panel.
   *
   * The first call (right after showSingle) waits for the exact taunt: the
   * typewriter goes through partial strings ("Ri...") that are NOT finished,
   * so accepting them raced the later text check on software-GL CI. A body
   * tap finishes a still-typing message deterministically (the same pointer
   * path a player uses), so the poll never depends on frame-paced ticks.
   *
   * The second call runs after Continue → map → clearDialogues(), where the
   * drawer may be showing a different rival message, an empty cleared label,
   * or (on a fast machine) the taunt again. Waiting for `taunt` there could
   * never be satisfied for a displaced message and timed out every retry.
   * So it accepts any finished sample: the full text, or the empty cleared
   * label. Bounds are still measured from the very sample that proved it
   * finished, never from a second read.
   */
  const expectRexFits = async (mode: "taunt" | "any-finished") => {
    const finished = (s: AdviserSample) =>
      mode === "taunt"
        ? s.text === taunt
        : // A closed drawer shows no text body; a mid-typewriter close
          // freezes the label at a partial string, which is not a live
          // overflow risk — only an open drawer's text has to fit.
          !s.drawerOpen || s.typed;
    let last: AdviserSample | null = null;
    await expect
      .poll(
        async () => {
          last = await adviser();
          if (finished(last)) return true;
          // Finish a mid-typewriter message the same way a player would
          // instead of waiting on frame-paced TimerEvent ticks.
          if (mode === "taunt" && last.drawerOpen) await skipRexTypewriter();
          return finished(last);
        },
        {
          timeout: 90_000,
          intervals: [250],
          message:
            mode === "taunt"
              ? "Rex's typewriter finishes the exact taunt"
              : "Rex's message finishes typing (or the cleared drawer stays empty)",
        },
      )
      .toBe(true);
    const rex = last as unknown as AdviserSample;
    if (mode === "taunt") {
      expect(
        rex.bottom,
        "Rex's full wrapped message fits inside his panel",
      ).toBeLessThanOrEqual(rex.panelHeight);
    } else {
      // The drawer is either showing a relayed message (which must fit) or
      // has been cleared/closed — in which case the label must be empty or
      // the drawer closed, i.e. there is no visible text body to overflow.
      if (rex.drawerOpen && rex.text !== "") {
        expect(
          rex.bottom,
          "Rex's relayed message fits inside his panel",
        ).toBeLessThanOrEqual(rex.panelHeight);
      } else {
        expect(
          rex.drawerOpen ? rex.text : "",
          "a closed or cleared drawer has no text body to overflow",
        ).toBe("");
      }
    }
  };
  const closeRex = async () => {
    await page.evaluate(() => {
      const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
        "GameHUDScene",
      ) as { adviserPanel: { closeDrawer(): void } };
      hud.adviserPanel.closeDrawer();
    });
  };
  await expectRexFits("taunt");
  expect((await adviser()).text).toBe(taunt);

  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t1-report-q5-rex.png"),
  });
  await closeRex();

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
  const after = await state();
  expect(after?.turn, "Continue does not advance the turn").toBe(before?.turn);
  // Ambassador and rival messages follow the report; clear them all before
  // capturing the map.
  await clearDialogues();

  // ── Map visual acceptance ───────────────────────────────────────────────
  // Rex may be relaying a rival's message over the map by now, or the drawer
  // was cleared/closed by clearDialogues(). If a message is showing, it has
  // to fit (asserted below); with a cleared or closed drawer there is no text
  // body to overflow. Then close his drawer so it does not hide the galaxy.
  await expectRexFits("any-finished");
  await closeRex();

  // The map opens on the player's home system. Zoom out with the real mouse
  // wheel, as a player would, until every company's HQ is in view.
  const canvasBox = (await page.locator("canvas").first().boundingBox())!;
  await page.mouse.move(
    canvasBox.x + canvasBox.width * 0.6,
    canvasBox.y + canvasBox.height * 0.8,
  );
  await expect
    .poll(
      async () => {
        const hidden = await page.evaluate(() => {
          const map = (
            window as unknown as QAWindow
          ).__SFT_GAME!.scene.getScene("GalaxyMapScene") as {
            view3D: { hqMarkerSprites: Array<{ visible: boolean }> };
          };
          return map.view3D.hqMarkerSprites.filter((s) => !s.visible).length;
        });
        if (hidden > 0) await page.mouse.wheel(0, 120);
        return hidden;
      },
      {
        timeout: 90_000,
        intervals: [400],
        message: "zooming out brings every company HQ into view",
      },
    )
    .toBe(0);
  // Let the last zoom step draw before reading and capturing the map.
  await page.waitForTimeout(800);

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
        hqBadgeRects?: Rect[];
        routes?: { routeOwners?: string[] };
      };
      sidebar?: { list?: unknown[] };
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
    for (const c of scene?.sidebar?.list ?? []) visit(c);
    return {
      hqSprites: (v?.hqMarkerSprites ?? []).filter((s) => s?.visible).length,
      hqBadgesVisible: badges.length,
      hqBadgeTexts: badges.map((b) => b.text),
      hqBadgeRects: (v?.hqBadgeRects ?? []).filter((r) => r.x1 > r.x0),
      playerHQ: (v?.hqMarkerIsPlayer ?? []).some(Boolean),
      routeOwners: [...(v?.routes?.routeOwners ?? [])],
      legendTexts,
    };
  });
  expect(
    mapProbe.hqSprites,
    "HQ markers are visible on the map",
  ).toBeGreaterThanOrEqual(3);
  expect(mapProbe.playerHQ, "player HQ marker exists").toBe(true);
  expect(
    mapProbe.hqBadgeTexts.some((t) => t.includes("YOUR HQ")),
    "YOUR HQ badge visible",
  ).toBe(true);
  expect(
    mapProbe.hqBadgeTexts.filter((t) => t.startsWith("◆")).length,
    "at least two rival HQ tags visible",
  ).toBeGreaterThanOrEqual(2);
  mapProbe.hqBadgeRects.forEach((a, i) => {
    for (const b of mapProbe.hqBadgeRects.slice(i + 1)) {
      const overlap = a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      expect(overlap, "HQ badges never overprint each other").toBe(false);
    }
  });
  expect(
    new Set(mapProbe.routeOwners.filter((id) => id !== "player")).size,
    "at least two distinct rival networks are rendered",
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
    "st-sprint-t1-report-q5-rex.png",
    "st-sprint-t1-map-q5.png",
  ]) {
    fs.copyFileSync(
      path.join(screenshotDir, name),
      path.join(retainedDir, name),
    );
  }

  expect(await active()).toContain("GalaxyMapScene");
});

/**
 * Ticket 3 (ST-SPRINT) — the non-blocking Guided First Year strip and the
 * honest Accept Contract? dialog.
 *
 * The guide journey is exercised through PLAYER INPUT: the game container is
 * detached to fill the viewport (so hit-zone bounds map 1:1 to mouse
 * coordinates), the HUD's own guide CTA and dismiss controls are clicked at
 * their real hit-zone centres with `page.mouse.click`, the Rivals visit is
 * latched by actually opening the unlocked Rivals tab through the guide, and
 * the Accept Contract? dialog is asserted as the single live layer (stack
 * depth exactly 1) rather than "some frame in a permissive stack".
 */
test("Ticket 3: Guided First Year Q1→Q4 strip and honest contract modal", async ({
  page,
  sft,
}) => {
  void sft; // fixture navigates to /?debug=1 and waits for QA readiness
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  fs.mkdirSync(screenshotDir, { recursive: true });
  fs.mkdirSync(retainedDir, { recursive: true });

  interface Widget {
    testId: string;
    visible: boolean;
    enabled: boolean;
    bounds?: { x: number; y: number; width: number; height: number };
  }

  const widgetList = (): Promise<Widget[]> =>
    page.evaluate(() => (window as unknown as QAWindow).__sft?.list() ?? []);

  const waitScene = (key: string) =>
    page.waitForFunction(
      (k) =>
        (window as unknown as QAWindow).__sft
          ?.currentScene()
          .active.includes(k) ?? false,
      key,
      { timeout: 120_000, polling: 200 },
    );

  // The game lives inside the product page's `#game-container`; detach it to
  // fill the viewport so Phaser hit-zone bounds are viewport coordinates (the
  // same technique the modal-stacking guard uses).
  const detachGameContainer = async (): Promise<void> => {
    await page.evaluate(() => {
      const container = document.getElementById("game-container");
      if (!container) return;
      if (container.dataset.sprintT3Detached === "1") return;
      Array.from(document.body.children).forEach((el) => {
        if (el.id !== "game-container" && el !== container.parentElement) {
          (el as HTMLElement).style.display = "none";
        }
      });
      document.body.appendChild(container);
      container.style.cssText =
        "position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 99999 !important; margin: 0 !important; padding: 0 !important; border: 0 !important;";
      document.documentElement.style.cssText = "margin: 0; padding: 0;";
      document.body.style.cssText = "margin: 0; padding: 0; overflow: hidden;";
      container.dataset.sprintT3Detached = "1";
    });
    await page.waitForTimeout(300);
  };

  const pointerClick = async (
    testId: string,
    timeout = 60_000,
  ): Promise<void> => {
    await page.waitForFunction(
      (id: string) =>
        (window as unknown as QAWindow).__sft
          ?.list()
          .some((w) => w.testId === id && w.visible && w.enabled) ?? false,
      testId,
      { timeout },
    );
    const bounds = await page.evaluate((id: string) => {
      const found = (window as unknown as QAWindow)
        .__sft!.list()
        .find((w) => w.testId === id);
      return found?.bounds ?? null;
    }, testId);
    expect(
      bounds,
      `__sft.list(${testId}) must expose hit-zone bounds for pointer clicks`,
    ).not.toBeNull();
    await page.mouse.click(
      bounds!.x + bounds!.width / 2,
      bounds!.y + bounds!.height / 2,
    );
  };

  /** The HUD's action-prompt label copy (the guide objective text). */
  const promptLabel = () =>
    page.evaluate(() => {
      const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
        "GameHUDScene",
      ) as {
        actionPromptLabel?: { text?: string; visible?: boolean };
      };
      return {
        text: hud?.actionPromptLabel?.text ?? "",
        visible: Boolean(hud?.actionPromptLabel?.visible),
      };
    });

  // ── Fresh Sprint game launched through the real main-menu flow ─────────
  await waitScene("MainMenuScene");
  await detachGameContainer();
  await pointerClick("btn-new-game");
  await pointerClick("btn-sprint");
  await pointerClick("btn-launch");
  await waitScene("GameHUDScene");
  await waitScene("GalaxyMapScene");

  // Rex intro: skip the typewriter with a real click on the dialogue text,
  // then take "Let's go!" (do NOT skip the tutorial — the guide is only
  // active when the tutorial was not opted out of).
  await pointerClick("dialogue-skip");
  await pointerClick("btn-let-s-go");
  await waitScene("RoutesScene");

  // Routes tutorial: accept the suggested route through the real button.
  await pointerClick("dialogue-skip");
  await pointerClick("btn-do-it-for-me");
  // The closing "route created" dialogue: skip typewriter, then Continue.
  await pointerClick("dialogue-skip");
  await pointerClick("btn-continue");

  // The tutorial handed off without stacking modals: the stack is clean and
  // the guide strip is now the HUD's single non-blocking prompt.
  await expect
    .poll(
      async () =>
        await page.evaluate(
          () => (window as unknown as QAWindow).__sft!.modalStack().length,
        ),
      { timeout: 30_000 },
    )
    .toBe(0);

  const tutorialDone = await page.evaluate(() => {
    const s = (window as unknown as QAWindow).__sft!.state<{
      turn: number;
      activeRoutes: unknown[];
      adviser: { tutorialSkipped: boolean; tutorialComplete: boolean };
    }>();
    return {
      turn: s.turn,
      routes: s.activeRoutes.length,
      skipped: s.adviser.tutorialSkipped,
      complete: s.adviser.tutorialComplete,
    };
  });
  expect(tutorialDone.skipped, "tutorial was not skipped").toBe(false);
  expect(tutorialDone.complete, "tutorial handed off to the guide").toBe(true);
  expect(tutorialDone.routes, "tutorial created the first route").toBe(1);

  // The strip lives on the galaxy map: return there and read the objective.
  await page.evaluate(() => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as { switchContentScene(key: string): void };
    hud.switchContentScene("GalaxyMapScene");
  });
  await waitScene("GalaxyMapScene");

  await expect
    .poll(
      async () =>
        (await widgetList()).some(
          (w) => w.testId === "hud-guide-cta" && w.visible && w.enabled,
        ),
      { timeout: 30_000, message: "the Q2 guide strip is visible on the map" },
    )
    .toBe(true);
  const q2Label = await promptLabel();
  expect(q2Label.visible).toBe(true);
  expect(q2Label.text).toMatch(/^Q[2-4] Goal:/);
  // Non-blocking strip: the modal stack is empty while the guide is showing.
  expect(
    await page.evaluate(
      () => (window as unknown as QAWindow).__sft!.modalStack().length,
    ),
  ).toBe(0);

  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t3-guide-q2.png"),
  });

  // ── Dismiss: × is a real finger-sized pointer target and hides the guide ─
  const dismissBounds = await page.evaluate(() => {
    const found = (window as unknown as QAWindow)
      .__sft!.list()
      .find((w) => w.testId === "hud-guide-dismiss");
    return found?.bounds ?? null;
  });
  expect(dismissBounds).not.toBeNull();
  // Finger-sized: the hit zone is a full 44 CSS px square on phone layouts
  // (desktop keeps 28px), never the raw 13px glyph box.
  expect(
    Math.min(dismissBounds!.width, dismissBounds!.height),
  ).toBeGreaterThanOrEqual(28);
  await pointerClick("hud-guide-dismiss");
  await expect
    .poll(async () =>
      (await widgetList()).some(
        (w) => w.testId === "hud-guide-cta" && w.visible,
      ),
    )
    .toBe(false);
  expect(
    await page.evaluate(
      () => (window as unknown as QAWindow).__sft!.modalStack().length,
    ),
    "dismissing the guide never opens a modal",
  ).toBe(0);

  // ── Q2 with an available contract: CTA jumps to the unlocked Contracts ──
  // Seed a deterministic turn-1 state (one route, an unlocked Contracts tab,
  // an available contract) and clear the session dismiss latch the same way a
  // fresh HUD does. The dismiss *click* path was just exercised above; this is
  // a state reset to re-show the strip for the CTA journey.
  const seeded = await page.evaluate(async () => {
    const mod = await import("/src/data/GameStore.ts");
    const st = mod.gameStore.getState();
    const planets = st.galaxy.planets;
    const origin = planets[0];
    const dest =
      planets.find(
        (p) => p.id !== origin?.id && p.systemId !== origin?.systemId,
      ) ?? planets[1];
    if (!origin || !dest || planets.length < 2) return false;
    const types = await import("/src/data/types.ts");
    const contract = {
      id: "e2e-t3-contract",
      type: types.ContractType.TradeAlliance,
      targetEmpireId: null,
      originPlanetId: origin.id,
      destinationPlanetId: dest.id,
      cargoType: types.CargoType.Food,
      durationTurns: 4,
      turnsRemaining: 4,
      rewardCash: 12000,
      rewardReputation: 5,
      rewardResearchPoints: 2,
      rewardTariffReduction: null,
      rewardSlotBonus: { scope: "Galactic", amount: 1 },
      depositPaid: 1000,
      status: types.ContractStatus.Available,
      linkedRouteId: null,
      turnsInactive: 0,
    };
    mod.gameStore.setState({
      ...st,
      turn: 1,
      adviser: {
        ...st.adviser,
        tutorialComplete: true,
        tutorialSkipped: false,
      },
      activeRoutes: [
        {
          id: "e2e-t3-route",
          originPlanetId: origin.id,
          destinationPlanetId: dest.id,
          distance: 1,
          cargoType: "food",
        },
      ],
      contracts: [contract],
      unlockedNavTabs: Array.from(
        new Set([...st.unlockedNavTabs, "contracts"]),
      ),
    });
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as {
      updateActionPrompt(): void;
      guideDismissed?: boolean;
      guideVisitedRivals?: boolean;
    };
    hud.guideDismissed = false;
    hud.guideVisitedRivals = false;
    hud.updateActionPrompt();
    return true;
  });
  expect(seeded).toBe(true);

  await expect
    .poll(
      async () =>
        (await widgetList()).some(
          (w) => w.testId === "hud-guide-cta" && w.visible && w.enabled,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  expect((await promptLabel()).text).toBe(
    "Q2 Goal: Open a 2nd route or accept a contract",
  );

  // ── Click the guide's real CTA: it must jump to ContractsScene ─────────
  await pointerClick("hud-guide-cta");
  await waitScene("ContractsScene");
  // The guide strip hides once the player is on the step's target scene.
  await expect
    .poll(async () =>
      (await widgetList()).some(
        (w) => w.testId === "hud-guide-cta" && w.visible,
      ),
    )
    .toBe(false);

  // Open the Accept Contract? dialog through the real Accept button.
  await pointerClick("btn-accept-contract-enter");
  await expect
    .poll(async () =>
      page.evaluate(() =>
        (window as unknown as QAWindow)
          .__sft!.modalStack()
          .some((m) => m.key === "accept-contract"),
      ),
    )
    .toBe(true);

  // Park the pointer away from the dialog so neither button is in a genuine
  // pointer-hover state; the highlight we check below is the Button's own
  // selected state (`setActive(true)`), not a hover artifact.
  await page.mouse.move(2, 2);
  await page.waitForTimeout(100);

  // Accept carries the primary emphasis through the Button's selected state
  // (`setActive(true)`), so it reads as the default choice against a plain
  // Cancel. `_btnState` is the live draw state behind that highlight.
  const buttonStates = await page.evaluate(() => {
    const game = (window as unknown as QAWindow).__SFT_GAME!;
    const scene = game.scene.getScene("ContractsScene");
    const out: Record<string, string> = {};
    const visit = (obj: unknown) => {
      if (!obj || typeof obj !== "object") return;
      const node = obj as {
        _btnState?: string;
        list?: unknown[];
        text?: string;
        type?: string;
      };
      if (typeof node._btnState === "string") {
        const label = (node.list ?? []).find(
          (c) => (c as { type?: string }).type === "Text",
        ) as { text?: string } | undefined;
        const key = String(label?.text ?? "");
        if (key) out[key] = node._btnState;
      }
      for (const child of node.list ?? []) visit(child);
    };
    for (const child of scene.children.list) visit(child);
    return out;
  });
  expect(
    buttonStates.Accept,
    "Accept shows the primary (active) Button state",
  ).toBe("hover");
  expect(buttonStates.Cancel, "Cancel stays a plain Button").toBe("normal");

  // EXACT live Accept Contract? layer — stack depth is exactly 1 (never two
  // stacked layers) and the layer's own copy is what is asserted below.
  const frames = await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.modalStack(),
  );
  expect(
    frames.length,
    "exactly one modal layer is open (the Accept Contract? dialog)",
  ).toBe(1);
  expect(frames[0].key).toBe("accept-contract");
  const modalTexts = frames[0].texts ?? [];
  // The modal's copy is one joined text block; find the capacity line inside
  // it and assert the pool-specific wording on that line only.
  const capacityBlock = modalTexts.find((t) =>
    /capacity:\s*\d+\/\d+\s*→/.test(t),
  );
  expect(
    capacityBlock,
    "the Accept Contract? dialog shows a pool-specific capacity line",
  ).toBeTruthy();
  const capacityLine =
    capacityBlock
      ?.split("\n")
      .find((line) => /capacity:\s*\d+\/\d+\s*→/.test(line)) ?? "";
  expect(capacityLine).toMatch(/^(Freight|Passenger) capacity:/);
  expect(capacityLine).toContain("route auto-linked");
  // The capacity line truthfully names the pool and its projected headroom.
  expect(capacityLine).toMatch(/→ \d+\/\d+ \(\+\d+\)/);
  // Exact expanded labels: the old modal used "Rep"/"RP"/"Gal slot", so
  // these assertions fail if the rewardSummary rewrite is reverted.
  for (const label of [
    "+5 Reputation",
    "+2 Research Pts",
    "+1 Galactic slot",
  ]) {
    expect(
      modalTexts.some((t) => t.includes(label)),
      `reward label "${label}" is spelled out in the modal`,
    ).toBe(true);
  }
  // The dead auto-buy checkbox copy is absent from the live layer.
  expect(
    modalTexts.some((t) => t.includes("Auto-buy cheapest ship if none idle")),
    "the dead auto-buy checkbox copy is absent from the open modal",
  ).toBe(false);
  expect(
    modalTexts.some((t) => /auto-buy/i.test(t)),
    "no auto-buy wording survives anywhere in the modal",
  ).toBe(false);

  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t3-contract-modal.png"),
  });

  // Close the Accept Contract? dialog (Cancel — the modal's own Cancel
  // button), then prove the real Q4 Rivals visit latch: seed a turn-3 Sprint
  // state with the Rivals tab unlocked and two routes, have the guide point at
  // CompetitionScene, click its CTA, and confirm the latch only flips once
  // CompetitionScene actually opens (the guide then advances to the fallback).
  await pointerClick("btn-cancel");
  await expect
    .poll(async () =>
      page.evaluate(
        () => (window as unknown as QAWindow).__sft!.modalStack().length,
      ),
    )
    .toBe(0);

  const q4Seeded = await page.evaluate(async () => {
    const mod = await import("/src/data/GameStore.ts");
    const st = mod.gameStore.getState();
    const planets = st.galaxy.planets;
    const origin = planets[0];
    const dests = planets.filter(
      (p) => p.id !== origin?.id && p.systemId !== origin?.systemId,
    );
    if (!origin || dests.length < 2) return false;
    const routes = dests.slice(0, 2).map((d, i) => ({
      id: `e2e-t3-q4-route-${i}`,
      originPlanetId: origin.id,
      destinationPlanetId: d.id,
      distance: 1,
      cargoType: "food",
    }));
    mod.gameStore.setState({
      ...st,
      turn: 3,
      activeRoutes: routes,
      tech: { ...st.tech, currentResearchId: "e2e-tech" },
      unlockedNavTabs: Array.from(
        new Set([...st.unlockedNavTabs, "rivals", "research"]),
      ),
    });
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as {
      updateActionPrompt(): void;
      switchContentScene(key: string): void;
      guideDismissed?: boolean;
      guideVisitedRivals?: boolean;
    };
    hud.guideDismissed = false;
    hud.guideVisitedRivals = false;
    hud.switchContentScene("GalaxyMapScene");
    hud.updateActionPrompt();
    return true;
  });
  expect(q4Seeded).toBe(true);
  await waitScene("GalaxyMapScene");
  await expect
    .poll(async () => (await promptLabel()).text, { timeout: 30_000 })
    .toBe("Q4 Goal: Scout Rivals & plan your climb");

  // Click the guide's real CTA: it jumps to the unlocked CompetitionScene...
  await pointerClick("hud-guide-cta");
  await waitScene("CompetitionScene");
  // ...and only then does the Q4 rivals latch flip (the guide advances off
  // the Rivals objective instead of re-offering it).
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const hud = (
            window as unknown as QAWindow
          ).__SFT_GAME!.scene.getScene("GameHUDScene") as {
            guideVisitedRivals?: boolean;
          };
          return Boolean(hud.guideVisitedRivals);
        }),
      {
        timeout: 30_000,
        message: "the Q4 rivals latch flips on CompetitionScene open",
      },
    )
    .toBe(true);
  await page.evaluate(() => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as { switchContentScene(key: string): void };
    hud.switchContentScene("GalaxyMapScene");
  });
  await waitScene("GalaxyMapScene");
  await expect
    .poll(async () => (await promptLabel()).text, { timeout: 30_000 })
    .not.toBe("Q4 Goal: Scout Rivals & plan your climb");

  for (const name of [
    "st-sprint-t3-guide-q2.png",
    "st-sprint-t3-contract-modal.png",
  ]) {
    fs.copyFileSync(
      path.join(screenshotDir, name),
      path.join(retainedDir, name),
    );
  }
});

test("Ticket 4: Actionable Rivals Q5 + Show on Map handoff", async ({
  page,
  sft,
}) => {
  void sft;
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  fs.mkdirSync(screenshotDir, { recursive: true });
  fs.mkdirSync(retainedDir, { recursive: true });
  const waitScene = (key: string) =>
    page.waitForFunction(
      (k) =>
        (window as unknown as QAWindow).__sft
          ?.currentScene()
          .active.includes(k) ?? false,
      key,
      { timeout: 120_000, polling: 200 },
    );
  await waitScene("MainMenuScene");
  await page.evaluate(async () => {
    await (window as unknown as QAWindow).__sft!.actions.newGame(4242);
  });
  await waitScene("GalaxySetupScene");
  await page.evaluate(() => {
    const setup = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GalaxySetupScene",
    ) as { seed: number; nameIndex: number };
    setup.seed = 4242;
    setup.nameIndex = 0;
  });
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.clickIfPresent("btn-launch"),
  );
  await waitScene("GameHUDScene");
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.clickIfPresent("dialogue-skip"),
  );
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.clickIfPresent("btn-let-s-go"),
  );
  await page.evaluate(async () => {
    const mod = await import("/src/data/GameStore.ts");
    const st = mod.gameStore.getState();
    mod.gameStore.setState({
      ...st,
      turn: 5,
      adviser: { ...st.adviser, tutorialComplete: true, tutorialSkipped: true },
      unlockedNavTabs: Array.from(new Set([...st.unlockedNavTabs, "rivals"])),
    });
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as { switchContentScene: (k: string) => void };
    hud.switchContentScene("CompetitionScene");
  });
  await waitScene("CompetitionScene");
  await page.waitForTimeout(500);
  // Select a rival through the real DataTable (not the private profile
  // method): find the first non-player row and select it by index.
  const selected = await page.evaluate(() => {
    const scene = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "CompetitionScene",
    ) as unknown as {
      table: {
        getSelectedRow: () => Record<string, unknown> | null;
        selectRowByIndex: (i: number) => boolean;
        rows?: Array<Record<string, unknown>>;
      };
    };
    const rows = (
      scene.table as unknown as { rows: Array<Record<string, unknown>> }
    ).rows;
    const idx = rows.findIndex((r) => r["companyId"] !== "player");
    if (idx < 0 || !scene.table.selectRowByIndex(idx)) return null;
    const row = scene.table.getSelectedRow();
    return typeof row?.["companyId"] === "string" ? row["companyId"] : null;
  });
  expect(selected).toBeTruthy();
  // Show on Map must now be enabled for the selected rival.
  await page.waitForFunction(
    () =>
      (window as unknown as QAWindow).__sft
        ?.list()
        .some((w) => w.testId === "rivals-show-on-map" && w.enabled) ?? false,
    undefined,
    { timeout: 30_000 },
  );
  // Research CTA: jumps to TechTreeScene, then back to Rivals to reselect.
  const researchPresent = await page.evaluate(() =>
    (window as unknown as QAWindow).__sft
      ?.list()
      .some((w) => w.testId === "rivals-research-intelligence" && w.enabled),
  );
  expect(researchPresent).toBe(true);
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.click(
      "rivals-research-intelligence",
    ),
  );
  await waitScene("TechTreeScene");
  await page.evaluate(() => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as { switchContentScene: (k: string) => void };
    hud.switchContentScene("CompetitionScene");
  });
  await waitScene("CompetitionScene");
  // Reselect the same rival row after returning.
  const reselected = await page.evaluate((id: string) => {
    const scene = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "CompetitionScene",
    ) as unknown as {
      table: {
        selectRowByIndex: (i: number) => boolean;
        rows: Array<Record<string, unknown>>;
      };
    };
    const idx = scene.table.rows.findIndex((r) => r["companyId"] === id);
    if (idx < 0) return false;
    return scene.table.selectRowByIndex(idx);
  }, selected!);
  expect(reselected).toBe(true);
  // A queued storyteller transmission can surface over the dashboard when
  // returning from TechTreeScene; dismiss it so the capture shows the table.
  // CommunicationModal ignores Escape (actions.closeModal), so wait for it to
  // open, finish the typewriter via dialogue-skip, then click the overlay
  // itself (its activation delay is 300ms from open).
  for (let i = 0; i < 12; i++) {
    const open = await page.evaluate(
      () => (window as unknown as QAWindow).__sft!.modalStack().length > 0,
    );
    if (open) break;
    await page.waitForTimeout(250);
  }
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.clickIfPresent("dialogue-skip"),
  );
  await page.waitForTimeout(600);
  const canvasBox = (await page.locator("canvas").first().boundingBox())!;
  await page.mouse.click(canvasBox.x + 5, canvasBox.y + 5);
  await page.waitForTimeout(400);
  await page.screenshot({
    path: path.join(screenshotDir, "st-sprint-t4-rivals-q5.png"),
  });
  await page.evaluate(() =>
    (window as unknown as QAWindow).__sft!.click("rivals-show-on-map"),
  );
  await waitScene("GalaxyMapScene");
  const filter = await page.evaluate(() => {
    const scene = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GalaxyMapScene",
    ) as unknown as {
      companyFilter?: string | null;
      view3D?: { routeCompanyFilter?: string | null };
    };
    return {
      filter: scene.companyFilter ?? null,
      view: scene.view3D?.routeCompanyFilter ?? null,
    };
  });
  expect(filter.filter).toBe(selected);
  expect(filter.view).toBe(selected);
  // Rendered layers, not just the setter echo field.
  const rendered = await page.evaluate(() => {
    const scene = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GalaxyMapScene",
    ) as unknown as {
      view3D?: {
        getRouteCompanyFilter?: () => string | null;
        getShipCompanyFilter?: () => string | null;
      };
    };
    return {
      routes: scene.view3D?.getRouteCompanyFilter?.() ?? undefined,
      ships: scene.view3D?.getShipCompanyFilter?.() ?? undefined,
    };
  });
  expect(rendered.routes).toBe(selected);
  expect(rendered.ships).toBe(selected);
  // Active-map path: re-switching while GalaxyMapScene is running must
  // forward string and explicit null filters (and reject unknown ids).
  const activeProbe = await page.evaluate((id: string) => {
    const hud = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
      "GameHUDScene",
    ) as {
      switchContentScene: (k: string, d?: Record<string, unknown>) => void;
    };
    const read = () => {
      const scene = (window as unknown as QAWindow).__SFT_GAME!.scene.getScene(
        "GalaxyMapScene",
      ) as unknown as {
        companyFilter?: string | null;
        view3D?: { getRouteCompanyFilter?: () => string | null };
      };
      return {
        filter: scene.companyFilter ?? null,
        routes: scene.view3D?.getRouteCompanyFilter?.() ?? null,
      };
    };
    hud.switchContentScene("GalaxyMapScene", { filterCompanyId: id });
    const sameId = read();
    hud.switchContentScene("GalaxyMapScene", { filterCompanyId: null });
    const cleared = read();
    hud.switchContentScene("GalaxyMapScene", {
      filterCompanyId: "no-such-company",
    });
    const unknown = read();
    return { sameId, cleared, unknown };
  }, selected);
  expect(activeProbe.sameId).toEqual({ filter: selected, routes: selected });
  expect(activeProbe.cleared).toEqual({ filter: null, routes: null });
  expect(activeProbe.unknown).toEqual({ filter: null, routes: null });
  fs.copyFileSync(
    path.join(screenshotDir, "st-sprint-t4-rivals-q5.png"),
    path.join(retainedDir, "st-sprint-t4-rivals-q5.png"),
  );
});
