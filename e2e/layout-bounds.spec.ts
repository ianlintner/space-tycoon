import { test, expect } from "./fixtures/sft.ts";
import type { Page } from "@playwright/test";
import type * as Phaser from "phaser";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Regression net for PLAYABLE.md's "decent look everywhere" line.
 *
 * Every case asserts that `__sft.layout.textOverflows()` reports zero visible
 * text objects escaping the 1280x720 camera viewport or their nearest panel
 * bounds owner. Later ST-LOOK tickets add one-line entries to SCENE_CASES —
 * no new test bodies — for GameHUD + GalaxyMap, TechTree, MainMenu, GameOver.
 *
 * The HUD case additionally guards the turn-1 legibility fixes: the two
 * top-right hint blocks must not overlap, the player empire name must render
 * in full, and the marquee ticker's text must stay inside the viewport
 * vertically.
 */

const VIEWPORT = { width: 1280, height: 720 };
const SEED = 20261130;

/**
 * Copy the HUD action-prompt slot (`GameHUDScene.actionPromptLabel`) can show
 * on the turn-1 galaxy map: the legacy generic hint, or the Guided First Year
 * Q1 objective that replaces it once the strip is live. The object itself is
 * identity-checked in `hudTexts`; this list only validates its wording.
 */
const PROMPT_COPY = ["Open Routes", "Q1 Goal:"] as const;

interface LayoutSceneCase {
  name: string;
  scene: string;
  preset?: "quick" | "standard" | "epic";
  /** Optional scene init payload, for later tickets. */
  data?: object;
  /** Optional named capture for the PR's before/after evidence. */
  capture?: string;
  /** Boot a real turn-1 campaign before switching scenes. */
  setup?: "started-game" | "game-over";
  viewport?: { width: number; height: number };
  hud?: boolean;
}

const SCENE_CASES: LayoutSceneCase[] = [
  {
    name: "setup-quick",
    scene: "GalaxySetupScene",
    preset: "quick",
    capture: "st-look-1-setup-1280",
  },
  { name: "setup-standard", scene: "GalaxySetupScene", preset: "standard" },
  { name: "setup-epic", scene: "GalaxySetupScene", preset: "epic" },
  {
    name: "hud-turn1-1280",
    scene: "GameHUDScene",
    setup: "started-game",
    capture: "st-look-2-hud-1280",
    hud: true,
  },
  {
    name: "hud-turn1-1366",
    scene: "GameHUDScene",
    setup: "started-game",
    viewport: { width: 1366, height: 768 },
    capture: "st-look-2-hud-1366",
    hud: true,
  },
  {
    name: "techtree-1280",
    scene: "TechTreeScene",
    setup: "started-game",
    capture: "st-look-3-techtree-1280",
  },
  {
    name: "menu-1280",
    scene: "MainMenuScene",
    capture: "st-look-3-menu-1280",
  },
  {
    name: "menu-1366",
    scene: "MainMenuScene",
    viewport: { width: 1366, height: 768 },
  },
  {
    name: "gameover-1280",
    scene: "GameOverScene",
    setup: "game-over",
    capture: "st-look-3-gameover-1280",
  },
];

const ARTIFACT_DIR =
  process.env.SFT_LOOK_ARTIFACT_DIR ??
  path.join(process.cwd(), "docs", "pr-screenshots", "st-look-2");
const CAPTURE_PHASE = process.env.SFT_LOOK_CAPTURE_PHASE ?? "before";

interface TextRect {
  scene: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Read the current Phaser text objects straight from the QA game handle. */
async function hudTexts(page: Page): Promise<{
  texts: TextRect[];
  playerEmpireName: string;
  gameHeight: number;
  /** The real HUD action-prompt label (identity-checked), if it is visible. */
  actionPrompt: TextRect | null;
}> {
  return page.evaluate(() => {
    const game = (window as unknown as { __SFT_GAME: Phaser.Game }).__SFT_GAME;
    const state = (
      window as unknown as { __sft: { state: () => unknown } }
    ).__sft.state() as {
      playerEmpireId: string;
      galaxy: { empires: { id: string; name: string }[] };
    };
    const playerEmpireName =
      state.galaxy.empires.find((e) => e.id === state.playerEmpireId)?.name ??
      "";
    const texts: TextRect[] = [];
    const visit = (obj: Phaser.GameObjects.GameObject, scene: string) => {
      const candidate = obj as Phaser.GameObjects.Text;
      if (candidate.type === "Text" && candidate.text && candidate.visible) {
        const b = candidate.getBounds();
        texts.push({
          scene,
          text: candidate.text,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
        });
      }
      const parent = obj as Phaser.GameObjects.Container;
      if (parent.list) for (const child of parent.list) visit(child, scene);
    };
    for (const s of game.scene.getScenes(true)) {
      for (const o of s.children.list) visit(o, s.scene.key);
    }
    // Identity-anchor the action-prompt slot: read the HUD's own label object
    // rather than accepting any scene text that happens to start with the
    // prompt copy (that would let a misplaced/leaked duplicate pass).
    const hud = game.scene.getScene("GameHUDScene") as unknown as {
      actionPromptLabel?: Phaser.GameObjects.Text;
    };
    const label = hud?.actionPromptLabel;
    let actionPrompt: TextRect | null = null;
    if (
      label &&
      label.type === "Text" &&
      label.text &&
      label.visible &&
      label.active !== false
    ) {
      const b = label.getBounds();
      actionPrompt = {
        scene: "GameHUDScene",
        text: label.text,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
      };
    }
    return {
      texts,
      playerEmpireName,
      gameHeight: game.scale.gameSize.height,
      actionPrompt,
    };
  });
}

function intersects(a: TextRect, b: TextRect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** Detach the game from the marketing layout so Phaser owns the viewport. */
async function detachGameContainer(page: Page): Promise<void> {
  await page.evaluate(() => {
    const container = document.getElementById("game-container");
    if (!container) return;
    if (container.dataset.layoutBoundsDetached === "1") return;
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
    container.dataset.layoutBoundsDetached = "1";
  });
}

async function settleResize(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(200);
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(600);
}

test.describe("Layout bounds", () => {
  test.beforeAll(() => {
    if (!fs.existsSync(ARTIFACT_DIR)) {
      fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    }
  });

  for (const sceneCase of SCENE_CASES) {
    test(`${sceneCase.name}: no text outside its panel or the viewport`, async ({
      page,
      sft,
    }) => {
      await page.setViewportSize(sceneCase.viewport ?? VIEWPORT);
      await sft.ready();
      // BootScene keeps a right-aligned loading stack positioned from the
      // pre-resize viewport. Wait for it to hand off before measuring text.
      await page.waitForFunction(
        () =>
          (window.__sft?.currentScene().active ?? []).includes("MainMenuScene"),
        undefined,
        { timeout: 30_000 },
      );
      await detachGameContainer(page);
      if (sceneCase.setup === "started-game") {
        await sft.seed(SEED);
        await sft.actions.newGame(SEED);
        await page.waitForTimeout(800);
        await sft.clickIfPresent("btn-launch");
        await page.waitForTimeout(800);
        await sft.actions.closeModal();
        await page.waitForTimeout(300);
      }
      if (sceneCase.setup === "game-over") {
        await sft.seed(SEED);
        await sft.actions.newGame(SEED);
        await page.waitForTimeout(800);
        await sft.clickIfPresent("btn-launch");
        await page.waitForTimeout(800);
        await sft.actions.closeModal();
        await sft.actions.forceGameOver("completed", {
          keepAdviserSecret: true,
        });
      } else {
        await sft.actions.openScene(sceneCase.scene, sceneCase.data);
      }
      await sft.readyWithWidgets();
      // HUD boot can queue a storyteller "Incoming Transmission" modal after
      // the setup modal; dismiss both so captures show the actual chrome.
      await sft.actions.closeModal();
      await page.waitForTimeout(250);
      await sft.actions.closeModal();
      await page.waitForTimeout(250);
      if (sceneCase.preset) {
        await sft.click(`btn-${sceneCase.preset}`);
        await page.waitForTimeout(250);
      }
      await settleResize(page);

      if (sceneCase.capture) {
        await page.locator("#game-container").screenshot({
          path: path.join(
            ARTIFACT_DIR,
            `${sceneCase.capture}-${CAPTURE_PHASE}.png`,
          ),
        });
      }

      const overflows = await sft.textOverflows();
      expect(
        overflows,
        `text overflows in ${sceneCase.scene}:\n${JSON.stringify(overflows, null, 2)}`,
      ).toEqual([]);

      if (sceneCase.hud) {
        const { texts, playerEmpireName, gameHeight, actionPrompt } =
          await hudTexts(page);
        const mapHint = texts.find((t) => t.text.startsWith("Scroll zoom"));
        // Turn 1 hosts the Guided First Year strip (Q1 objective) in the
        // action-prompt slot; older saves/builds without it show the generic
        // "Open Routes …" hint instead. The label is identity-anchored to the
        // HUD's own `actionPromptLabel` (not just any scene text with that
        // copy), so a misplaced or duplicated prompt cannot satisfy this.
        expect(mapHint, "turn-1 map hint").toBeDefined();
        expect(actionPrompt, "turn-1 action prompt").not.toBeNull();
        expect(
          PROMPT_COPY.some((prefix) => actionPrompt!.text.startsWith(prefix)),
          `action prompt copy ${JSON.stringify(actionPrompt!.text)} should be the Q1 goal or the legacy hint`,
        ).toBe(true);
        expect(
          intersects(mapHint!, actionPrompt!),
          `top-right hints overlap: ${JSON.stringify({ mapHint, actionPrompt })}`,
        ).toBe(false);

        expect(playerEmpireName).not.toBe("");
        const empireNameText = texts.find((t) =>
          t.text.replace(/\n/g, " ").includes(playerEmpireName),
        );
        expect(
          empireNameText,
          `player empire name ${JSON.stringify(playerEmpireName)} must render in full`,
        ).toBeDefined();
        expect(empireNameText!.text).not.toContain("…");

        const tickerText = texts.find((t) => t.text.startsWith("[TOP]"));
        expect(tickerText, "news ticker text").toBeDefined();
        expect(tickerText!.y).toBeGreaterThanOrEqual(0);
        expect(
          tickerText!.y + tickerText!.height,
          `ticker clipped below the viewport (height=${gameHeight})`,
        ).toBeLessThanOrEqual(gameHeight);
      }
    });
  }
});

/** Direct access to the HUD's layout objects for cross-scene regressions. */
interface HudLayoutProbe {
  activeScene: string;
  phase: string;
  promptVisible: boolean;
  promptLabel: string;
  cash: { x: number; y: number; width: number; height: number };
  charters: { x: number; y: number; width: number; height: number };
  research: { x: number; y: number; width: number; height: number };
  chip: { x: number; y: number; width: number; height: number };
  ticker: { x: number; y: number; width: number; height: number };
  tickerText: { x: number; y: number; width: number; height: number } | null;
  /** Bounds of the live HorizontalNewsTicker mask (viewport inset), if any. */
  tickerMask: { x: number; y: number; width: number; height: number } | null;
  /** Every visible HUD-owned Text string (for stale-copy + collision checks). */
  hudTexts: string[];
}

async function probeHudLayout(page: Page): Promise<HudLayoutProbe> {
  return page.evaluate(() => {
    const game = (window as unknown as { __SFT_GAME: Phaser.Game }).__SFT_GAME;
    const hud = game.scene.getScene("GameHUDScene") as unknown as Record<
      string,
      any
    >;
    const rect = (obj: any) => {
      const b = obj.getBounds();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    };
    const tickerTexts = hud.children.list.filter(
      (o: any) => o.type === "Text" && String(o.text).startsWith("[TOP]"),
    );
    // The live ticker exposes its inset mask/scroll geometry via getViewport();
    // read it back so the E2E asserts containment on the real instance rather
    // than only on the pure getTickerViewport function.
    const tickerViewport =
      typeof hud.newsTicker?.getViewport === "function"
        ? hud.newsTicker.getViewport()
        : null;
    let tickerMask: HudLayoutProbe["tickerMask"] = null;
    if (tickerViewport) {
      tickerMask = {
        x: tickerViewport.x,
        y: tickerViewport.y,
        width: tickerViewport.width,
        height: tickerViewport.height,
      };
    }
    const hudTexts: string[] = [];
    const seen = new Set<unknown>();
    const visit = (obj: any, depth: number) => {
      if (!obj || depth > 12 || seen.has(obj)) return;
      seen.add(obj);
      const t = obj as Phaser.GameObjects.Text;
      if (t.type === "Text" && t.text && t.visible && t.alpha > 0) {
        hudTexts.push(t.text.replace(/\n/g, " "));
      }
      const c = obj as Phaser.GameObjects.Container;
      if (c.list) for (const child of c.list) visit(child, depth + 1);
    };
    for (const o of hud.children.list) visit(o, 0);
    return {
      activeScene: String(hud.activeContentScene),
      phase: String((window as any).__sft.state().phase),
      promptVisible:
        hud.actionPromptBg.visible === true &&
        hud.actionPromptLabel.visible === true,
      promptLabel: String(hud.actionPromptLabel.text),
      cash: rect(hud.cashLabel),
      charters: rect(hud.routeSlotLabel),
      research: rect(hud.researchLabel),
      chip: rect(hud.statusChipBg),
      ticker: rect(hud.tickerBg),
      tickerText: tickerTexts.length > 0 ? rect(tickerTexts[0]) : null,
      tickerMask,
      hudTexts,
    };
  });
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

async function bootStartedGame(page: Page, sft: any): Promise<void> {
  await sft.ready();
  await page.waitForFunction(
    () => (window.__sft?.currentScene().active ?? []).includes("MainMenuScene"),
    undefined,
    { timeout: 30_000 },
  );
  await detachGameContainer(page);
  await sft.seed(SEED);
  await sft.actions.newGame(SEED);
  await page.waitForTimeout(800);
  await sft.clickIfPresent("btn-launch");
  await page.waitForTimeout(800);
  await sft.actions.closeModal();
  await page.waitForTimeout(300);
  await sft.actions.closeModal();
  await page.waitForTimeout(200);
}

async function switchHudScene(page: Page, scene: string): Promise<void> {
  await page.evaluate((key) => {
    const game = (window as unknown as { __SFT_GAME: Phaser.Game }).__SFT_GAME;
    const hud = game.scene.getScene("GameHUDScene") as unknown as {
      switchContentScene: (name: string) => void;
    };
    hud.switchContentScene(key);
  }, scene);
  await page.waitForTimeout(250);
}

/** The complete set of non-map content scenes the prompt must never cover. */
const NON_MAP_SCENES = [
  "RoutesScene",
  "SimPlaybackScene",
  "TurnReportScene",
  "TechTreeScene",
  "ContractsScene",
  "FinanceScene",
  "FleetScene",
  "MarketScene",
  "DiplomacyScene",
  "EmpireScene",
  "CompetitionScene",
  "StationBuilderScene",
];

/**
 * Any floating copy that previously leaked across scene boundaries. If a
 * visible HUD label still contains one of these outside the map/planning
 * context, the prompt scope fix is incomplete.
 */
const STALE_PROMPT_COPY = [
  "Open Routes",
  "Simulating",
  "Quarter complete",
  "contracts available",
  "No active research",
  "In debt",
  // Guided First Year objectives live in the same prompt slot and must obey
  // the same map-only scope — never leak onto a content scene.
  "Q1 Goal:",
  "Q2 Goal:",
  "Q3 Goal:",
  "Q4 Goal:",
  "Go →",
];

/**
 * Assert the HUD's right-cluster metrics (Charters/Research/Cash) do not
 * overlap each other. Independent of the prompt, so it holds on the map too.
 */
function assertRightClusterClear(probe: HudLayoutProbe): void {
  expect(overlaps(probe.charters, probe.cash), "Charters overlaps cash").toBe(
    false,
  );
  expect(overlaps(probe.research, probe.cash), "Research overlaps cash").toBe(
    false,
  );
  expect(
    overlaps(probe.charters, probe.research),
    "Charters overlaps Research",
  ).toBe(false);
}

/**
 * Assert the HUD's action prompt is clear on a non-map content scene: the
 * prompt must be hidden and its stale copy gone from the visible HUD text.
 */
function assertHudChromeClear(probe: HudLayoutProbe, scene: string): void {
  expect(
    probe.promptVisible,
    `action prompt must be hidden on ${scene}: ${JSON.stringify(probe)}`,
  ).toBe(false);
  const stale = STALE_PROMPT_COPY.filter((needle) =>
    probe.hudTexts.some((t) => t.includes(needle)),
  );
  expect(stale, `stale floating prompt copy visible on ${scene}`).toEqual([]);
  assertRightClusterClear(probe);
}

/** The live ticker's mask/scroll text must stay inside its strip bounds. */
function assertTickerContained(probe: HudLayoutProbe): void {
  expect(probe.tickerMask, "live ticker filter mask").not.toBeNull();
  const mask = probe.tickerMask!;
  expect(mask.x).toBeGreaterThanOrEqual(probe.ticker.x);
  expect(mask.y).toBeGreaterThanOrEqual(probe.ticker.y);
  expect(mask.x + mask.width).toBeLessThanOrEqual(
    probe.ticker.x + probe.ticker.width,
  );
  expect(mask.y + mask.height).toBeLessThanOrEqual(
    probe.ticker.y + probe.ticker.height,
  );
  expect(probe.tickerText, "ticker text").not.toBeNull();
  const text = probe.tickerText!;
  expect(text.y).toBeGreaterThanOrEqual(probe.ticker.y);
  expect(text.y + text.height).toBeLessThanOrEqual(
    probe.ticker.y + probe.ticker.height,
  );
}

test.describe("AUDIT-POLISH-1 HUD chrome", () => {
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1440, height: 900 },
  ]) {
    test(`action prompt is map-only and the right cluster is clear at ${viewport.width}x${viewport.height}`, async ({
      page,
      sft,
    }) => {
      await page.setViewportSize(viewport);
      await bootStartedGame(page, sft);
      await settleResize(page);
      // TurnReportScene redirects back to the map when there is no turn
      // history, so seed one deterministic result before the scene loop.
      await page.evaluate(async () => {
        const mod = await import("/src/data/GameStore.ts");
        const state = mod.gameStore.getState();
        mod.gameStore.update({
          history: [
            {
              turn: state.turn,
              revenue: 1000,
              fuelCosts: 100,
              maintenanceCosts: 50,
              loanPayments: 0,
              tariffCosts: 0,
              otherCosts: 0,
              netProfit: 850,
              cashAtEnd: state.cash,
              cargoDelivered: {},
              passengersTransported: 0,
              eventsOccurred: [],
              routePerformance: [],
              aiSummaries: [],
            },
          ],
        });
      });
      await page.waitForTimeout(250);
      await switchHudScene(page, "GalaxyMapScene");

      const map = await probeHudLayout(page);
      expect(map.promptVisible, `map prompt at ${viewport.width}`).toBe(true);
      expect(map.promptLabel).not.toBe("");
      assertRightClusterClear(map);
      expect(map.cash.y + map.cash.height).toBeLessThanOrEqual(
        map.chip.y + map.chip.height,
      );
      expect(map.charters.y).toBeGreaterThanOrEqual(map.chip.y);
      expect(map.research.y + map.research.height).toBeLessThanOrEqual(
        map.chip.y + map.chip.height,
      );
      assertTickerContained(map);

      for (const scene of NON_MAP_SCENES) {
        await switchHudScene(page, scene);
        const probe = await probeHudLayout(page);
        assertHudChromeClear(probe, scene);
      }

      await switchHudScene(page, "GalaxyMapScene");
      const backOnMap = await probeHudLayout(page);
      expect(
        backOnMap.promptVisible,
        "action prompt returns on the map in planning",
      ).toBe(true);
      expect(await sft.textOverflows()).toEqual([]);
    });
  }

  test("real End Turn → SimPlaybackScene hides the floating prompt", async ({
    page,
    sft,
  }) => {
    await page.setViewportSize(VIEWPORT);
    await bootStartedGame(page, sft);
    await settleResize(page);
    // A real `+=` End Turn requires at least one active route, otherwise
    // handleEndTurn() opens the "no routes" confirm modal instead of going
    // to SimPlaybackScene. Seed a minimal valid route from the live galaxy's
    // first two planets so the simulator has real endpoints.
    await page.evaluate(async () => {
      const mod = await import("/src/data/GameStore.ts");
      const state = mod.gameStore.getState();
      const [a, b] = state.galaxy.planets;
      if (!a || !b) return;
      mod.gameStore.update({
        activeRoutes: [
          {
            id: "e2e-endturn-route",
            originPlanetId: a.id,
            destinationPlanetId: b.id,
            distance: 1,
            cargoType: "food",
          },
        ],
      });
    });
    await page.waitForTimeout(250);

    await sft.actions.endTurn();
    await page.waitForFunction(
      () =>
        (window.__sft?.currentScene().active ?? []).includes(
          "SimPlaybackScene",
        ),
      undefined,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(400);

    const probe = await probeHudLayout(page);
    expect(probe.activeScene, "sim playback is the content scene").toBe(
      "SimPlaybackScene",
    );
    expect(probe.phase, "real End Turn flips phase to simulation").toBe(
      "simulation",
    );
    expect(
      probe.promptVisible,
      "floating prompt hidden during real sim playback",
    ).toBe(false);
    const stale = probe.hudTexts.filter(
      (t) => t.includes("Simulating") || t.includes("Open Routes"),
    );
    expect(
      stale,
      "no duplicate sim-header or prompt copy during playback",
    ).toEqual([]);
    assertRightClusterClear(probe);
    assertTickerContained(probe);
  });

  test("audio mute toggle changes and persists state", async ({
    page,
    sft,
  }) => {
    await page.setViewportSize(VIEWPORT);
    await bootStartedGame(page, sft);

    const result = await page.evaluate(() => {
      const game = (window as unknown as { __SFT_GAME: Phaser.Game })
        .__SFT_GAME;
      const hud = game.scene.getScene("GameHUDScene") as unknown as Record<
        string,
        any
      >;
      hud.toggleSettingsPanel("audio");
      const panel = hud.settingsPanel;
      const muteLabel = panel.tracked.find(
        (o: any) => o.type === "Text" && o.text === "Mute All",
      );
      const valueLabel = panel.tracked.find(
        (o: any) =>
          o.type === "Text" && (o.text === "On" || o.text === "Muted"),
      );
      const button = panel.tracked.find(
        (o: any) =>
          o.hitZone && o.list?.some((c: any) => c.text === "Toggle Mute"),
      );
      const before = valueLabel?.text;
      button?.hitZone.emit("pointerup");
      const afterMute = valueLabel?.text;
      const raw = localStorage.getItem("sft_audio_settings");
      button?.hitZone.emit("pointerup");
      const afterUnmute = valueLabel?.text;
      panel.close();
      return {
        before,
        afterMute,
        afterUnmute,
        raw,
        muteLabelFound: Boolean(muteLabel),
      };
    });
    expect(result.muteLabelFound, "Mute All row").toBe(true);
    expect(result.before).toBe("On");
    expect(result.afterMute).toBe("Muted");
    expect(result.afterUnmute).toBe("On");
    expect(result.raw).toContain('"musicVolume":0');
    expect(result.raw).toContain('"sfxVolume":0');
  });
});
