import { test, expect } from "./fixtures/sft.ts";
import * as fs from "node:fs";
import * as path from "node:path";

const OUT = path.join(process.cwd(), "test-results/st-sprint");

test.describe("ST-SPRINT accessibility UI", () => {
  test("text scale toggles live, preserves state, persists", async ({
    page,
  }) => {
    // The `sft` fixture is lazy and only runs when destructured, so
    // navigate explicitly BEFORE any evaluate (localStorage is denied
    // on about:blank). Set the scale, then reload so Theme.ts picks it
    // up at module init, as a real first load would.
    await page.goto("/?debug=1");
    await page.waitForFunction(
      () => typeof (window as any).__sft !== "undefined",
      undefined,
      { timeout: 30000 },
    );
    await page.evaluate(() => localStorage.setItem("sft-ui-text-scale", "1"));
    await page.goto("/?debug=1");
    await page.waitForFunction(
      () => typeof (window as any).__sft !== "undefined",
      undefined,
      { timeout: 30000 },
    );
    await page.evaluate(async () => {
      await (window as any).__sft.actions.newGame(42);
    });
    const before = await page.evaluate(() => (window as any).__sft.state());
    const fontSizesBefore = await page.evaluate(() => {
      const game = (window as any).__SFT_GAME;
      const sizes: number[] = [];
      for (const s of game.scene.getScenes(true)) {
        for (const o of s.children.list)
          if (o.type === "Text" && o.visible)
            sizes.push(parseInt(String(o.style.fontSize), 10));
      }
      return sizes;
    });
    expect(fontSizesBefore.length).toBeGreaterThan(0);
    // Open settings via HUD test id if present; fall back to direct setTextScale path.
    const clicked = await page
      .evaluate(
        () => (window as any).__sft.clickIfPresent?.("hud-settings") ?? null,
      )
      .catch(() => null);
    void clicked;
    await page.evaluate(() => {
      const game = (window as any).__SFT_GAME;
      const hud = game.scene.getScene("GameHUDScene");
      hud?.reloadForDisplayChange?.(1.15);
    });
    const stored = await page.evaluate(() =>
      localStorage.getItem("sft-ui-text-scale"),
    );
    expect(stored).toBe("1.15");
    const after = await page.evaluate(() => (window as any).__sft.state());
    expect(after.turn).toBe(before.turn);
    expect(after.cash).toBe(before.cash);
    const fontSizesAfter = await page.evaluate(() => {
      const game = (window as any).__SFT_GAME;
      const sizes: number[] = [];
      for (const s of game.scene.getScenes(true)) {
        for (const o of s.children.list)
          if (o.type === "Text" && o.visible)
            sizes.push(parseInt(String(o.style.fontSize), 10));
      }
      return sizes;
    });
    expect(Math.max(...fontSizesAfter)).toBeGreaterThan(
      Math.max(...fontSizesBefore),
    );
    fs.mkdirSync(OUT, { recursive: true });
    await page.screenshot({
      path: path.join(OUT, "st-sprint-t5-scale115.png"),
    });
    await page.evaluate(() => {
      const hud = (window as any).__SFT_GAME.scene.getScene("GameHUDScene");
      hud?.reloadForDisplayChange?.(1.3);
    });
    expect(
      await page.evaluate(() => localStorage.getItem("sft-ui-text-scale")),
    ).toBe("1.3");
    await page.reload();
    await page.waitForFunction(
      () => typeof (window as any).__sft !== "undefined",
      undefined,
      { timeout: 30000 },
    );
    expect(
      await page.evaluate(() => localStorage.getItem("sft-ui-text-scale")),
    ).toBe("1.3");
    fs.mkdirSync(OUT, { recursive: true });
    await page.screenshot({
      path: path.join(OUT, "st-sprint-t5-scale130.png"),
    });
  });

  test("urgency and status markers carry non-colour symbols", async ({
    page,
  }) => {
    await page.goto("/?debug=1");
    await page.waitForFunction(
      () => typeof (window as any).__sft !== "undefined",
      undefined,
      { timeout: 30000 },
    );
    await page.evaluate(async () => {
      await (window as any).__sft.actions.newGame(42);
    });
    await page.evaluate(async () => {
      await (window as any).__sft.actions.openScene?.("FleetScene");
    });
    await page.waitForTimeout(500);
    const glyphs = await page.evaluate(() => {
      const game = (window as any).__SFT_GAME;
      const found: string[] = [];
      const visit = (o: any) => {
        if (o.type === "Text" && o.visible && /^[!▲●✓i]/.test(String(o.text)))
          found.push(String(o.text));
        if (o.list) for (const c of o.list) visit(c);
      };
      for (const s of game.scene.getScenes(true))
        for (const o of s.children.list) visit(o);
      return found;
    });
    // FleetScene renders live StatusChips with semantic glyph prefixes.
    expect(glyphs.length).toBeGreaterThan(0);
    fs.mkdirSync(OUT, { recursive: true });
    await page.screenshot({
      path: path.join(OUT, "st-sprint-t5-focus-badges.png"),
    });
  });

  test("Tab produces at most one visible focus ring", async ({ page }) => {
    await page.goto("/?debug=1");
    await page.waitForFunction(
      () => typeof (window as any).__sft !== "undefined",
      undefined,
      { timeout: 30000 },
    );
    await page.evaluate(async () => {
      await (window as any).__sft.actions.newGame(42);
    });
    await page.waitForTimeout(500);
    await page.keyboard.press("Tab");
    await page.waitForTimeout(200);
    const ringCount = await page.evaluate(() => {
      const game = (window as any).__SFT_GAME;
      let n = 0;
      const visit = (list: any[]) => {
        for (const o of list) {
          // Only tagged focus rings count: many panel/border rectangles
          // share visible + strokeAlpha>0 + fillAlpha 0.
          if (o.type === "Rectangle" && o.visible && o.getData?.("focusRing"))
            n++;
          if (o.list) visit(o.list);
        }
      };
      for (const s of game.scene.getScenes(true)) visit(s.children.list);
      return n;
    });
    // Exactly one: <=1 alone would pass vacuously if Tab focused nothing.
    expect(ringCount).toBe(1);
  });
});
