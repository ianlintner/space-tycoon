import { test, expect } from "./fixtures/sft.ts";
import type { Page } from "@playwright/test";
import type * as Phaser from "phaser";

/**
 * ST-LOOK-3 ticket-specific assertions (TechTree / MainMenu / GameOver).
 * The generic text-overflow sweep lives in layout-bounds.spec.ts; these cover
 * what that query cannot see: masked tech-graph nodes, menu text legibility +
 * bottom margin, and the Rex panel not covering rankings/buttons.
 */

const SEED = 20261130;
const CAPTION_SIZE = 13; // theme.fonts.caption.size
const SPACING_LG = 24; // theme.spacing.lg

async function prepare(page: Page, sft: any, size: [number, number]) {
  await page.setViewportSize({ width: size[0], height: size[1] });
  await sft.ready();
  await page.waitForFunction(
    () => (window.__sft?.currentScene().active ?? []).includes("MainMenuScene"),
    undefined,
    { timeout: 30_000 },
  );
  await page.evaluate(() => {
    const c = document.getElementById("game-container");
    if (!c) return;
    Array.from(document.body.children).forEach((el) => {
      if (el.id !== "game-container" && el !== c.parentElement)
        (el as HTMLElement).style.display = "none";
    });
    document.body.appendChild(c);
    c.style.cssText =
      "position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 99999 !important; margin: 0 !important; padding: 0 !important; border: 0 !important;";
    document.body.style.cssText = "margin: 0; padding: 0; overflow: hidden;";
  });
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(800);
}

async function startCampaign(page: Page, sft: any) {
  await sft.seed(SEED);
  await sft.actions.newGame(SEED);
  await page.waitForTimeout(800);
  await sft.clickIfPresent("btn-launch");
  await page.waitForTimeout(800);
  await sft.actions.closeModal();
}

test.describe("ST-LOOK-3 regressions", () => {
  test("tech tree: initial view fits, labels legible", async ({
    page,
    sft,
  }) => {
    await prepare(page, sft, [1280, 720]);
    await startCampaign(page, sft);
    await sft.actions.openScene("TechTreeScene");
    await sft.readyWithWidgets();
    await page.waitForTimeout(500);

    const report = await page.evaluate(() => {
      const game = (window as unknown as { __SFT_GAME: Phaser.Game })
        .__SFT_GAME;
      const scene = game.scene.getScene("TechTreeScene") as any;
      const graph = scene.graph;
      const m = graph.getWorldTransformMatrix();
      const view = {
        x: m.tx,
        y: m.ty,
        w: graph.config.width,
        h: graph.config.height,
      };
      const clipped: string[] = [];
      const small: string[] = [];
      let visibleCount = 0;
      for (const [id, v] of graph.nodeViews as Map<string, any>) {
        // Nodes not fully inside the viewport are culled (hidden), never
        // shown half-clipped.
        if (!v.container.visible) continue;
        visibleCount++;
        const label = v.nameText as Phaser.GameObjects.Text;
        const b = label.getBounds();
        const box = v.container.getWorldTransformMatrix();
        const sc = box.scaleY as number;
        const px = parseFloat(label.style.fontSize) * sc;
        const left = Math.min(b.x, box.tx - (v.container.width / 2) * sc);
        const right = Math.max(b.right, box.tx + (v.container.width / 2) * sc);
        const top = box.ty - (v.container.height / 2) * sc;
        const bottom = Math.max(
          b.bottom,
          box.ty + (v.container.height / 2) * sc,
        );
        if (
          left < view.x ||
          right > view.x + view.w ||
          top < view.y ||
          bottom > view.y + view.h
        )
          clipped.push(id);
        if (px < 13) small.push(`${id}:${px.toFixed(1)}`);
      }
      const empty = scene.currentCard.emptyText as Phaser.GameObjects.Text;
      const eb = empty.getBounds();
      const cm = scene.currentCard.getWorldTransformMatrix();
      return {
        view,
        visibleCount,
        clipped,
        small,
        emptyRight: eb.right,
        emptyBottom: eb.bottom,
        cardRight: cm.tx + scene.currentCard.cardWidth,
        cardBottom: cm.ty + scene.currentCard.getCardHeight(),
      };
    });
    expect(report.visibleCount, JSON.stringify(report)).toBeGreaterThanOrEqual(
      12,
    );
    expect(report.clipped, JSON.stringify(report)).toEqual([]);
    expect(report.small, JSON.stringify(report)).toEqual([]);
    expect(report.emptyRight).toBeLessThanOrEqual(report.cardRight);
    expect(report.emptyBottom).toBeLessThanOrEqual(report.cardBottom);
  });

  for (const size of [
    [1280, 720],
    [1366, 768],
  ] as const) {
    test(`main menu ${size[0]}x${size[1]}: legible text, bottom margin`, async ({
      page,
      sft,
    }) => {
      await prepare(page, sft, [size[0], size[1]]);
      const r = await page.evaluate(() => {
        const game = (window as unknown as { __SFT_GAME: Phaser.Game })
          .__SFT_GAME;
        const scene = game.scene.getScene("MainMenuScene") as any;
        const H = game.scale.gameSize.height;
        const btn = scene.newGameButton;
        const dock = scene.dockBg as Phaser.GameObjects.Rectangle;
        const bottomGap = Math.min(
          H - (btn.y + btn.heightPx),
          H - (dock.y + dock.height),
        );
        const texts = [scene.deckText, scene.promptText, scene.statusText].map(
          (t: Phaser.GameObjects.Text) => ({
            text: t.text,
            size: parseFloat(t.style.fontSize),
            color: t.style.color,
            alpha: t.alpha,
          }),
        );
        return { bottomGap, texts };
      });
      expect(r.bottomGap, JSON.stringify(r)).toBeGreaterThanOrEqual(SPACING_LG);
      const lum = (hex: string, alpha: number) => {
        const bg = [5, 16, 26];
        const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        const f = c.map((v, i) => v * alpha + bg[i]! * (1 - alpha));
        const l = f.map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * l[0]! + 0.7152 * l[1]! + 0.0722 * l[2]!;
      };
      for (const t of r.texts) {
        expect(t.size, JSON.stringify(t)).toBeGreaterThanOrEqual(CAPTION_SIZE);
        const ratio =
          (lum(t.color, t.alpha) + 0.05) / (lum("#05101a", 1) + 0.05);
        expect(ratio, JSON.stringify(t)).toBeGreaterThanOrEqual(7);
      }
    });
  }

  test("game over: Rex panel inside viewport, clear of rankings/buttons", async ({
    page,
    sft,
  }) => {
    await prepare(page, sft, [1280, 720]);
    await startCampaign(page, sft);
    await sft.actions.forceGameOver("completed", { keepAdviserSecret: true });
    await sft.readyWithWidgets();
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const game = (window as unknown as { __SFT_GAME: Phaser.Game })
        .__SFT_GAME;
      const scene = game.scene.getScene("GameOverScene") as any;
      const W = game.scale.gameSize.width;
      const H = game.scale.gameSize.height;
      const rp = scene.revealPanel as Phaser.GameObjects.Container | null;
      if (!rp) return { present: false } as const;
      let u: { l: number; t: number; r: number; b: number } | null = null;
      const visit = (o: any) => {
        if (
          o.visible &&
          (o.type === "Rectangle" || o.type === "Text" || o.type === "Image")
        ) {
          const b = o.getBounds();
          if (b.width > 0 && b.height > 0) {
            u = u
              ? {
                  l: Math.min(u.l, b.x),
                  t: Math.min(u.t, b.y),
                  r: Math.max(u.r, b.right),
                  b: Math.max(u.b, b.bottom),
                }
              : { l: b.x, t: b.y, r: b.right, b: b.bottom };
          }
        }
        if (o.list) o.list.forEach(visit);
      };
      visit(rp);
      const btns = [scene.playAgainButton, scene.mainMenuButton].map(
        (b: any) => ({
          l: b.x,
          t: b.y,
          r: b.x + b.widthPx,
          b: b.y + b.heightPx,
        }),
      );
      const rk = scene.rankPanel;
      const rank = {
        l: rk.x,
        t: rk.y,
        r: rk.x + rk.width,
        b: rk.y + rk.height,
      };
      return { present: true, W, H, panel: u, btns, rank } as const;
    });
    expect(r.present).toBe(true);
    if (!r.present || !r.panel) return;
    const p = r.panel;
    expect(p.l, JSON.stringify(r)).toBeGreaterThanOrEqual(0);
    expect(p.t).toBeGreaterThanOrEqual(0);
    expect(p.r, JSON.stringify(r)).toBeLessThanOrEqual(r.W);
    expect(p.b, JSON.stringify(r)).toBeLessThanOrEqual(r.H);
    const hit = (a: typeof p, b: typeof p) =>
      a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    for (const b of r.btns) expect(hit(p, b), JSON.stringify(r)).toBe(false);
    expect(hit(p, r.rank), JSON.stringify(r)).toBe(false);
  });

  test("portrait prompt keeps Full Screen unbroken and explains rejection", async ({
    page,
    sft,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await sft.ready();
    const prompt = page.locator("[data-phone-prompt]");
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText(
      "Rotate your phone or tap Full Screen to play",
    );
    const span = prompt.locator(".phone-prompt__title .nowrap");
    await expect(span).toHaveText("Full Screen");
    expect(await span.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe(
      "nowrap",
    );

    const note = page.locator("[data-phone-fullscreen-fallback]");
    await expect(note).toBeHidden();
    await page.evaluate(() =>
      document.dispatchEvent(new Event("fullscreenerror")),
    );
    await expect(note).toBeVisible();
    await expect(note).toContainText("rotate your phone sideways to play");
  });

  test("main menu scrim, primary CTA and dense dock survive reflow", async ({
    page,
    sft,
  }) => {
    for (const [w, h] of [
      [1280, 720],
      [1440, 900],
      [844, 390],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await sft.ready();
      await page.waitForFunction(
        () => {
          const game = (window as unknown as { __SFT_GAME?: Phaser.Game })
            .__SFT_GAME;
          const scene = game?.scene.getScene("MainMenuScene") as
            | (Phaser.Scene & { primaryCtaRing?: Phaser.GameObjects.Graphics })
            | undefined;
          return Boolean(scene?.primaryCtaRing);
        },
        undefined,
        { timeout: 30_000 },
      );
      const report = await page.evaluate(() => {
        const game = (window as unknown as { __SFT_GAME: Phaser.Game })
          .__SFT_GAME;
        const scene = game.scene.getScene("MainMenuScene") as any;
        const ring = scene.primaryCtaRing as Phaser.GameObjects.Graphics;
        return {
          title: scene.titleText.text,
          dockAlpha: scene.dockBg.fillAlpha,
          ringCommands: ring.commandBuffer.length,
          btn: {
            x: scene.newGameButton.x,
            y: scene.newGameButton.y,
            w: scene.newGameButton.widthPx,
            h: scene.newGameButton.heightPx,
          },
          W: game.scale.gameSize.width,
          H: game.scale.gameSize.height,
        };
      });
      expect(report.title).toBe("STAR FREIGHT TYCOON");
      expect(report.dockAlpha).toBeGreaterThanOrEqual(0.88);
      expect(report.ringCommands).toBeGreaterThan(0);
      expect(report.btn.x).toBeGreaterThanOrEqual(0);
      expect(report.btn.x + report.btn.w).toBeLessThanOrEqual(report.W);
      expect(report.btn.y + report.btn.h).toBeLessThanOrEqual(report.H);
    }
  });
});
