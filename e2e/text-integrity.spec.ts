import { test, expect } from "./fixtures/sft.ts";
import type { Page } from "@playwright/test";
import type * as Phaser from "phaser";

/**
 * ST-LOOK follow-up net for what the DOM-style `__sft` overflow query cannot
 * see: ellipsis truncation, hard-sliced labels and text-on-text overlap.
 *
 *  (a) no visible Phaser Text ends in an ellipsis, and no visible text is a
 *      strict prefix of a known empire / sector name ("The Out");
 *  (b) no two visible text bounds overlap inside the tech-tree graph or the
 *      turn-report / galaxy-map labels.
 */

const VIEWPORT = { width: 1280, height: 720 };
const SEED = 20261130;

interface TextRect {
  scene: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface TextDump {
  texts: TextRect[];
  names: string[];
  gameWidth: number;
  gameHeight: number;
}

/** Visible Phaser Text objects across every active scene, with world bounds. */
async function dumpTexts(page: Page): Promise<TextDump> {
  return page.evaluate(() => {
    const game = (window as unknown as { __SFT_GAME: Phaser.Game }).__SFT_GAME;
    const state = (
      window as unknown as { __sft: { state: () => unknown } }
    ).__sft.state() as {
      galaxy: {
        empires: { name: string }[];
        sectors: { name: string }[];
      };
    };
    const names = [
      ...state.galaxy.empires.map((e) => e.name),
      ...state.galaxy.sectors.map((s) => s.name),
    ];
    const texts: {
      scene: string;
      text: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }[] = [];
    const visit = (
      obj: Phaser.GameObjects.GameObject,
      scene: string,
      parentsVisible: boolean,
    ) => {
      const o = obj as Phaser.GameObjects.Text;
      const visible = parentsVisible && o.visible !== false && o.alpha !== 0;
      if (!visible) return;
      if (o.type === "Text" && o.text && o.text.trim()) {
        const b = o.getBounds();
        texts.push({
          scene,
          text: o.text,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
        });
      }
      const parent = obj as Phaser.GameObjects.Container;
      if (parent.list) for (const c of parent.list) visit(c, scene, visible);
    };
    for (const s of game.scene.getScenes(true)) {
      for (const o of s.children.list) visit(o, s.scene.key, true);
    }
    return {
      texts,
      names,
      gameWidth: game.scale.gameSize.width,
      gameHeight: game.scale.gameSize.height,
    };
  });
}

function overlapArea(a: TextRect, b: TextRect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Pairs of texts whose bounds overlap by more than a sliver (>2px each way). */
export function overlappingPairs(texts: TextRect[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i];
      const b = texts[j];
      const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (w > 2 && h > 2 && overlapArea(a, b) > 0) {
        out.push(
          `"${a.text.replace(/\n/g, " ")}" (${Math.round(a.x)},${Math.round(a.y)} ${Math.round(a.width)}x${Math.round(a.height)}) × "${b.text.replace(/\n/g, " ")}" (${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)})`,
        );
      }
    }
  }
  return out;
}

/** Ellipsis-terminated texts and strict prefixes of known long names. */
export function truncations(dump: TextDump): string[] {
  const out: string[] = [];
  for (const t of dump.texts) {
    const s = t.text.trim();
    // `fitTextWithEllipsis` appends U+2026. A typed "..." is an authored
    // convention (e.g. the "Custom Route..." button), not truncation.
    if (s.endsWith("…")) {
      out.push(`[${t.scene}] ends in an ellipsis: ${JSON.stringify(s)}`);
      continue;
    }
    if (s.length >= 4) {
      const full = dump.names.find(
        (n) => n.length > s.length && n.startsWith(s),
      );
      if (full)
        out.push(
          `[${t.scene}] ${JSON.stringify(s)} is a hard-sliced prefix of ${JSON.stringify(full)}`,
        );
    }
  }
  return out;
}

async function settle(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(700);
}

test.describe("Text integrity (ellipsis / prefix / overlap)", () => {
  test.beforeEach(async ({ page, sft }) => {
    await page.setViewportSize(VIEWPORT);
    await sft.ready();
    await page.waitForFunction(
      () =>
        (window.__sft?.currentScene().active ?? []).includes("MainMenuScene"),
      undefined,
      { timeout: 30_000 },
    );
  });

  async function startGame(
    page: Page,
    sft: import("./fixtures/SftDriver.ts").SftDriver,
  ) {
    await sft.seed(SEED);
    await sft.actions.newGame(SEED);
    await page.waitForTimeout(800);
    await sft.clickIfPresent("btn-launch");
    await page.waitForTimeout(800);
    for (let i = 0; i < 3; i++) {
      await sft.actions.closeModal();
      await page.waitForTimeout(250);
    }
  }

  test("canvas bottom edge (HUD ticker) is inside the 1280x720 viewport", async ({
    page,
  }) => {
    const box = await page.evaluate(() => {
      const r = document
        .querySelector("#game-container canvas")!
        .getBoundingClientRect();
      return { bottom: r.bottom, ih: window.innerHeight };
    });
    expect(box.bottom).toBeLessThanOrEqual(box.ih);
  });

  test("setup cards: no ellipsis-truncated text", async ({ page, sft }) => {
    await sft.actions.openScene("GalaxySetupScene");
    await sft.readyWithWidgets();
    await settle(page);
    const dump = await dumpTexts(page);
    expect(truncations(dump)).toEqual([]);
  });

  test("routes finder: empire column is not hard-sliced", async ({
    page,
    sft,
  }) => {
    await startGame(page, sft);
    await sft.actions.openScene("RoutesScene");
    await sft.readyWithWidgets();
    await settle(page);
    const dump = await dumpTexts(page);
    expect(truncations(dump)).toEqual([]);
  });

  test("tech tree: no ellipsis and no overlapping text", async ({
    page,
    sft,
  }) => {
    await startGame(page, sft);
    await sft.actions.openScene("TechTreeScene");
    await sft.readyWithWidgets();
    await settle(page);
    const dump = await dumpTexts(page);
    const scoped = {
      ...dump,
      texts: dump.texts.filter((t) => t.scene === "TechTreeScene"),
    };
    expect(truncations(scoped)).toEqual([]);
    expect(overlappingPairs(scoped.texts)).toEqual([]);
  });

  test("tech tree: every node's text stays inside its own card", async ({
    page,
    sft,
  }) => {
    await startGame(page, sft);
    await sft.actions.openScene("TechTreeScene");
    await sft.readyWithWidgets();
    await settle(page);
    const escapes = await page.evaluate(() => {
      const game = (window as unknown as { __SFT_GAME: Phaser.Game })
        .__SFT_GAME;
      const out: string[] = [];
      const scene = game.scene.getScene("TechTreeScene");
      const walk = (list: Phaser.GameObjects.GameObject[]) => {
        for (const o of list) {
          const c = o as Phaser.GameObjects.Container;
          if (!c.list) continue;
          if (c.width === 100 && c.height === 80) {
            const card = {
              x0: c.x - 50,
              x1: c.x + 50,
              y0: c.y - 40,
              y1: c.y + 40,
            };
            for (const ch of c.list) {
              const t = ch as Phaser.GameObjects.Text;
              if (t.type !== "Text" || !t.text) continue;
              // Child bounds in the container's own space.
              const x0 = c.x + t.x - t.displayOriginX * t.scaleX;
              const y0 = c.y + t.y - t.displayOriginY * t.scaleY;
              const x1 = x0 + t.width * t.scaleX;
              const y1 = y0 + t.height * t.scaleY;
              if (
                x0 < card.x0 - 0.5 ||
                x1 > card.x1 + 0.5 ||
                y0 < card.y0 - 0.5 ||
                y1 > card.y1 + 0.5
              ) {
                out.push(
                  `${JSON.stringify(t.text)} y ${Math.round(y0 - card.y0)}..${Math.round(y1 - card.y0)} of 0..80`,
                );
              }
            }
          } else {
            walk(c.list as Phaser.GameObjects.GameObject[]);
          }
        }
      };
      walk(scene.children.list);
      return out;
    });
    expect(escapes).toEqual([]);
  });

  test("galaxy map: labels stay clear of the layer-toolbar column", async ({
    page,
    sft,
  }) => {
    await startGame(page, sft);
    await sft.actions.openScene("GalaxyMapScene");
    await page.waitForFunction(
      () =>
        (window.__sft?.currentScene().active ?? []).includes("GalaxyMapScene"),
      undefined,
      { timeout: 10_000 },
    );
    await settle(page);
    const hits = await page.evaluate(() => {
      const game = (window as unknown as { __SFT_GAME: Phaser.Game })
        .__SFT_GAME;
      const scene = game.scene.getScene("GalaxyMapScene") as unknown as {
        toolbar: {
          getBounds(): { x0: number; y0: number; x1: number; y1: number };
        };
        children: { list: Phaser.GameObjects.GameObject[] };
      };
      const r = scene.toolbar.getBounds();
      const out: string[] = [];
      const visit = (o: Phaser.GameObjects.GameObject) => {
        const t = o as Phaser.GameObjects.Text;
        if (t.visible === false || t.alpha === 0) return;
        if (t.type === "Text" && t.text) {
          const b = t.getBounds();
          if (
            b.x < r.x1 &&
            r.x0 < b.x + b.width &&
            b.y < r.y1 &&
            r.y0 < b.y + b.height
          )
            out.push(t.text);
        }
        const c = o as Phaser.GameObjects.Container;
        if (c.list) c.list.forEach(visit);
      };
      scene.children.list.forEach(visit);
      return out;
    });
    expect(hits).toEqual([]);
  });

  test("turn report + galaxy map: no ellipsis and no overlapping labels", async ({
    page,
    sft,
  }) => {
    await startGame(page, sft);
    await sft.actions.endTurn();
    await page.waitForTimeout(1800);
    for (let i = 0; i < 3; i++) {
      await sft.actions.closeModal();
      await page.waitForTimeout(250);
    }
    await sft.actions.openScene("TurnReportScene");
    await page.waitForFunction(
      () =>
        (window.__sft?.currentScene().active ?? []).includes("TurnReportScene"),
      undefined,
      { timeout: 10_000 },
    );
    await settle(page);
    const dump = await dumpTexts(page);
    expect(truncations(dump)).toEqual([]);
    const map = dump.texts.filter((t) =>
      ["TurnReportScene", "GalaxyMapScene"].includes(t.scene),
    );
    expect(overlappingPairs(map)).toEqual([]);
  });
});
