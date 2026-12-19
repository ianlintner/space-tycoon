import { test, expect } from "./fixtures/sft.ts";
import type { Page } from "@playwright/test";

/**
 * AUDIT-POLISH-2 guards. Assertions read live Phaser object bounds from the
 * running game (read-only). We start SimPlaybackScene on top of a live
 * GalaxyMapScene exactly like GameHUDScene does, then invoke the scene's own
 * popup method with known multi-line content so the layout check is
 * deterministic instead of depending on which events a seed happens to roll.
 * Phaser Containers report zero width/height, so rects come from children.
 */

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PlaybackGeometry {
  report: Rect | null;
  popups: Rect[];
  searchVisible: boolean | null;
  searchDomHidden: boolean | null;
}

async function playbackGeometry(page: Page): Promise<PlaybackGeometry> {
  return page.evaluate(() => {
    const game = (window as any).__SFT_GAME as {
      scene: { getScene(key: string): any };
    };
    const sim = game.scene.getScene("SimPlaybackScene");
    const galaxy = game.scene.getScene("GalaxyMapScene");
    type Candidate = {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      visible?: boolean;
      list?: Candidate[];
      type?: string;
      text?: string;
    };
    const childRects = (obj: Candidate | undefined): Rect[] =>
      (obj?.list ?? [])
        .filter((kid) => kid.visible !== false && kid.width && kid.height)
        .map((kid) => ({
          x: kid.x ?? 0,
          y: kid.y ?? 0,
          width: kid.width ?? 0,
          height: kid.height ?? 0,
        }));
    // FINANCIAL REPORT backing rectangle: 220×234 at local (0, 6).
    const reportContainer = sim?.rightPanelContainer as Candidate | undefined;
    const reportBg = childRects(reportContainer).find(
      (r) => r.width === 220 && r.height === 234,
    );
    const report = reportBg
      ? {
          x: (reportContainer?.x ?? 0) + reportBg.x,
          y: (reportContainer?.y ?? 0) + reportBg.y,
          width: reportBg.width,
          height: reportBg.height,
        }
      : null;

    const popups: Rect[] = [];
    for (const obj of sim?.children?.list ?? []) {
      const candidate = obj as Candidate;
      if (candidate.type !== "Container" || !candidate.list) continue;
      const bg = childRects(candidate).find(
        (r) => r.width >= 300 && r.width <= 311 && r.height >= 76,
      );
      if (bg) {
        popups.push({
          x: (candidate.x ?? 0) + bg.x,
          y: (candidate.y ?? 0) + bg.y,
          width: bg.width,
          height: bg.height,
        });
      }
    }
    const jumpInput = Array.from(document.querySelectorAll("input")).find(
      (el) => el.placeholder === "Jump to system…",
    ) as HTMLInputElement | undefined;
    return {
      report,
      popups,
      searchVisible: galaxy?.navDropdown?.visible ?? null,
      searchDomHidden: jumpInput ? jumpInput.style.display === "none" : null,
    };
  });
}

function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

test.describe("AUDIT-POLISH-2 layout guards", () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
  ]) {
    test(`sim playback keeps event cards off the report and hides search @ ${viewport.width}x${viewport.height}`, async ({
      page,
      sft,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewport);
      await sft.ready();
      await page.evaluate(() =>
        (window as any).__sft.actions.newGame(20261219),
      );
      await page.evaluate(() => {
        const mgr = (window as any).__SFT_GAME.scene;
        for (const s of mgr.getScenes(true)) mgr.stop(s.scene.key);
        mgr.start("GalaxyMapScene");
        mgr.start("SimPlaybackScene");
      });
      await page.waitForFunction(
        () =>
          (window as any).__sft
            ?.currentScene()
            .active.includes("SimPlaybackScene"),
        undefined,
        { timeout: 30_000 },
      );
      // Two cards, one with a four-line description (Temporal Echo).
      await page.evaluate(() => {
        const sim = (window as any).__SFT_GAME.scene.getScene(
          "SimPlaybackScene",
        );
        sim.showEventPopup(
          "Temporal Echo",
          "A rift in local spacetime repeats the last quarter's market news. " +
            "Prices flicker between two futures; traders report hearing tomorrow's " +
            "headlines today, then forgetting them by the following shift.",
          "opportunity",
        );
        sim.showEventPopup(
          "Ore Boom",
          "A rich seam has been confirmed on the frontier. Raw material output " +
            "is surging across the sector.",
          "opportunity",
        );
      });
      // Let the 400ms slide-in tween settle before measuring final bounds.
      await page.waitForFunction(
        () => {
          const game = (window as any).__SFT_GAME;
          const sim = game.scene.getScene("SimPlaybackScene");
          const containers = (sim?.children?.list ?? []).filter(
            (o: any) => o.type === "Container" && o.list?.length === 4,
          );
          return containers.some((c: any) =>
            c.list.some((k: any) => k.width >= 300 && k.width <= 311),
          );
        },
        undefined,
        { timeout: 10_000 },
      );
      await page.waitForTimeout(600);

      const geometry = await playbackGeometry(page);
      expect(geometry.popups.length).toBeGreaterThanOrEqual(2);
      expect(geometry.searchVisible).toBe(false);
      expect(geometry.searchDomHidden).toBe(true);
      expect(
        geometry.report,
        "FINANCIAL REPORT backing must be measurable",
      ).not.toBeNull();
      const report = geometry.report!;
      for (const popup of geometry.popups) {
        expect(
          overlaps(popup, report),
          "event card must not overlap FINANCIAL REPORT",
        ).toBe(false);
        expect(popup.height).toBeGreaterThanOrEqual(76);
        expect(popup.y + popup.height).toBeLessThanOrEqual(
          viewport.height - 24,
        );
      }
      const sorted = [...geometry.popups].sort((a, b) => a.y - b.y);
      for (let i = 1; i < sorted.length; i++) {
        expect(overlaps(sorted[i - 1], sorted[i])).toBe(false);
      }
      // The long-description card must actually be taller than the short one.
      expect(Math.max(...sorted.map((p) => p.height))).toBeGreaterThan(96);

      // Visual proof while the cards are still on screen.
      await page.screenshot({
        path: `test-results/audit-polish-sim-playback-${viewport.width}x${viewport.height}.png`,
      });
    });
  }

  test("dialogue choice cards keep multi-line labels clear of descriptions", async ({
    page,
    sft,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await sft.ready();
    await page.evaluate(() => (window as any).__sft.actions.newGame(20261219));
    await page.waitForTimeout(1000);
    await page.evaluate(async () => {
      const game = (window as any).__SFT_GAME;
      let hud = game.scene.getScene("GameHUDScene");
      if (!hud?.sys?.isActive()) {
        const mgr = game.scene;
        for (const s of mgr.getScenes(true)) mgr.stop(s.scene.key);
        mgr.start("GameHUDScene");
        hud = mgr.getScene("GameHUDScene");
      }
      hud.sceneUi.closeAll();
      const modPath = "/src/ui/DialogueModal.ts";
      const mod = await import(/* @vite-ignore */ modPath);
      void mod.openDialogueModal(
        hud,
        hud.sceneUi,
        {
          id: "audit-dialogue",
          variant: "standard",
          speaker: { kind: "ceo", id: "ceo-01" },
          introText:
            "A rival conglomerate offers to co-brand your freight lanes this quarter. " +
            "Their marketing team wants a decision before the quarter closes.",
          choiceEventId: "audit-choice",
          priority: "required",
        },
        {
          choiceEvent: {
            id: "audit-choice",
            title: "Marketing Crossroads",
            description: "Choose how to spend this quarter's budget.",
            category: "finance",
            options: [
              {
                id: "decline",
                label: "Decline — fund your own marketing instead.",
                outcomeDescription: "Predictable, uncreative.",
                effects: [{ type: "cashDelta", value: -5000 }],
              },
              {
                id: "accept",
                label: "Accept the offer",
                outcomeDescription: "A shortcut with strings attached.",
                effects: [{ type: "cashDelta", value: 12000 }],
              },
            ],
            optionSuccess: { decline: 82, accept: 60 },
          },
        },
      );
    });
    // Typewriter reveal finishes before the choice cards become visible.
    await page.waitForFunction(
      () =>
        (window as any).__sft
          ?.modalStack()
          ?.some((s: any) => s.key === "dialogue"),
      undefined,
      { timeout: 20_000 },
    );
    await page.waitForTimeout(6000);

    const layout = await page.evaluate(() => {
      const hud = (window as any).__SFT_GAME.scene.getScene("GameHUDScene");
      const cards: Array<{
        label: Rect | null;
        desc: Rect | null;
        cardH: number;
      }> = [];
      for (const obj of hud?.children?.list ?? []) {
        const candidate = obj as any;
        if (candidate.type !== "Container" || !candidate.list) continue;
        const label = candidate.list.find(
          (k: any) =>
            typeof k.text === "string" &&
            k.text.startsWith("Decline — fund your own"),
        );
        if (!label) continue;
        const desc = candidate.list.find(
          (k: any) => k.text === "Predictable, uncreative.",
        );
        const toRect = (k: any): Rect | null =>
          k?.width && k?.height
            ? {
                x: candidate.x + k.x,
                y: candidate.y + k.y,
                width: k.width,
                height: k.height,
              }
            : null;
        cards.push({
          label: toRect(label),
          desc: toRect(desc),
          cardH: candidate.getData("cardH") ?? 0,
        });
      }
      const stack = (window as any).__sft.modalStack();
      return {
        cards,
        stackKeys: stack?.map((s: any) => s.key) ?? [],
      };
    });
    expect(layout.stackKeys).toContain("dialogue");
    expect(layout.cards).toHaveLength(1);
    const card = layout.cards[0];
    expect(card.label).not.toBeNull();
    expect(card.desc).not.toBeNull();
    // Two-line label: its measured height must exceed one line, and the
    // description must begin strictly below the label's bounding box.
    expect(card.label!.height).toBeGreaterThan(24);
    expect(card.desc!.y).toBeGreaterThanOrEqual(
      card.label!.y + card.label!.height,
    );
    expect(card.cardH).toBeGreaterThan(88);
    await page.screenshot({
      path: "test-results/audit-polish-dialogue-1440x900.png",
    });
  });
});
