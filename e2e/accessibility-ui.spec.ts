import { test, expect } from "./fixtures/sft.ts";
import * as fs from "node:fs";
import * as path from "node:path";

const OUT = path.join(process.cwd(), "test-results/st-sprint");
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

type QA = {
  __sft?: {
    state<T>(): T;
    list(): Array<{ testId: string; visible: boolean; enabled: boolean }>;
    click(id: string): unknown;
    clickIfPresent(id: string): unknown;
    currentScene(): { active: string[] };
    modalStack(): Array<{ key: string | null }>;
    actions: { closeModal(): void };
  };
  __SFT_GAME?: {
    scene: {
      getScene(key: string): any;
      getScenes(active: boolean): Array<{ scene: { key: string } }>;
    };
  };
};

const active = (page: any) =>
  page.evaluate(
    () => (window as unknown as QA).__sft?.currentScene().active ?? [],
  );

async function waitWidget(page: any, id: string, timeout = 30_000) {
  await page.waitForFunction(
    (tid: string) =>
      (window as unknown as QA).__sft
        ?.list()
        .some((w) => w.testId === tid && w.visible) ?? false,
    id,
    { timeout, polling: 100 },
  );
}

async function launchCampaign(page: any) {
  await waitWidget(page, "btn-new-game");
  await page.evaluate(() =>
    (window as unknown as QA).__sft?.click("btn-new-game"),
  );
  await waitWidget(page, "btn-sprint");
  await page.evaluate(() =>
    (window as unknown as QA).__sft?.click("btn-sprint"),
  );
  await waitWidget(page, "btn-launch");
  await page.evaluate(() =>
    (window as unknown as QA).__sft?.click("btn-launch"),
  );
  await page.waitForFunction(
    () =>
      (window as unknown as QA).__sft
        ?.currentScene()
        .active.includes("GameHUDScene") ?? false,
    undefined,
    { timeout: 60_000, polling: 100 },
  );
}

async function dismissDialogues(page: any) {
  let idle = 0;
  for (let pass = 0; pass < 40 && idle < 3; pass++) {
    const progressed = await page.evaluate((modals: string[]) => {
      const sft = (window as unknown as QA).__sft;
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
    await page.waitForTimeout(250);
    idle = progressed ? 0 : idle + 1;
  }
  await page.evaluate(() =>
    (window as unknown as QA).__sft?.actions.closeModal(),
  );
  await page.waitForTimeout(300);
}

async function switchContent(page: any, key: string) {
  await page.evaluate((k: string) => {
    (window as unknown as QA).__SFT_GAME?.scene
      .getScene("GameHUDScene")
      ?.switchContentScene(k);
  }, key);
  await page.waitForFunction(
    (k: string) =>
      (window as unknown as QA).__sft?.currentScene().active.includes(k) ??
      false,
    key,
    { timeout: 30_000, polling: 100 },
  );
  await dismissDialogues(page);
}

async function ringCount(page: any) {
  return page.evaluate(() => {
    const game = (window as unknown as QA).__SFT_GAME;
    if (!game) return -1;
    let n = 0;
    const visit = (list: any[]) => {
      for (const o of list) {
        if (o.type === "Rectangle" && o.visible && o.getData?.("focusRing"))
          n++;
        if (o.list) visit(o.list);
      }
    };
    for (const s of game.scene.getScenes(true)) visit(s.children.list);
    return n;
  });
}

async function maxFont(page: any) {
  return page.evaluate(() => {
    const game = (window as unknown as QA).__SFT_GAME;
    if (!game) return 0;
    let m = 0;
    for (const s of game.scene.getScenes(true))
      for (const o of s.children.list)
        if (o.type === "Text" && o.visible)
          m = Math.max(m, parseInt(String(o.style.fontSize), 10) || 0);
    return m;
  });
}

async function missingTextures(page: any) {
  return page.evaluate(() => {
    const game = (window as unknown as QA).__SFT_GAME;
    if (!game) return -1;
    let n = 0;
    const visit = (list: any[]) => {
      for (const o of list) {
        if (o.textureKey === "__MISSING" || o.key === "__MISSING") n++;
        if (o.list) visit(o.list);
      }
    };
    for (const s of game.scene.getScenes(true)) visit(s.children.list);
    return n;
  });
}

test.describe("ST-SPRINT accessibility UI", () => {
  test("text scale toggles live, preserves state, persists across reload", async ({
    page,
    sft,
  }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sft.ready();
    await launchCampaign(page);
    await dismissDialogues(page);
    const before = await sft.state<{ turn: number; cash: number }>();
    const maxBefore = await maxFont(page);
    expect(maxBefore).toBeGreaterThan(0);

    await switchContent(page, "RoutesScene");
    await page.evaluate(() =>
      (window as unknown as QA).__SFT_GAME?.scene
        .getScene("GameHUDScene")
        ?.reloadForDisplayChange(1.15),
    );
    await page.waitForFunction(
      () =>
        ((window as unknown as QA).__sft
          ?.currentScene()
          .active.includes("GameHUDScene") &&
          (window as unknown as QA).__sft
            ?.currentScene()
            .active.includes("RoutesScene")) ??
        false,
      undefined,
      { timeout: 30_000, polling: 100 },
    );
    await page.waitForTimeout(600);
    expect(
      await page.evaluate(() => localStorage.getItem("sft-ui-text-scale")),
    ).toBe("1.15");
    const after = await sft.state<{ turn: number; cash: number }>();
    expect(after.turn).toBe(before.turn);
    expect(after.cash).toBe(before.cash);
    expect(await maxFont(page)).toBeGreaterThan(maxBefore);
    expect(await missingTextures(page)).toBe(0);
    fs.mkdirSync(OUT, { recursive: true });
    await page.screenshot({
      path: path.join(OUT, "st-sprint-t5-scale115.png"),
    });

    await page.evaluate(() =>
      (window as unknown as QA).__SFT_GAME?.scene
        .getScene("GameHUDScene")
        ?.reloadForDisplayChange(1.3),
    );
    await page.waitForFunction(
      () => localStorage.getItem("sft-ui-text-scale") === "1.3",
      undefined,
      { timeout: 10_000 },
    );
    await page.reload();
    await sft.ready();
    expect(
      await page.evaluate(() => localStorage.getItem("sft-ui-text-scale")),
    ).toBe("1.3");
    // Re-enter gameplay (reload returns to menu) and capture in-game at 130%.
    await launchCampaign(page);
    await dismissDialogues(page);
    await switchContent(page, "RoutesScene");
    expect(await missingTextures(page)).toBe(0);
    await page.screenshot({
      path: path.join(OUT, "st-sprint-t5-scale130.png"),
    });
  });

  test("urgency and status markers carry non-colour symbols on a live HUD screen", async ({
    page,
    sft,
  }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sft.ready();
    await launchCampaign(page);
    await dismissDialogues(page);
    await switchContent(page, "FleetScene");
    expect(await missingTextures(page)).toBe(0);
    const glyphs = await page.evaluate(() => {
      const game = (window as unknown as QA).__SFT_GAME;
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
    expect(glyphs.length).toBeGreaterThan(0);
    await page.keyboard.press("Tab");
    await page.waitForTimeout(300);
    expect(await ringCount(page)).toBe(1);
    fs.mkdirSync(OUT, { recursive: true });
    await page.screenshot({
      path: path.join(OUT, "st-sprint-t5-focus-badges.png"),
    });
  });

  test("Tab produces exactly one focus ring and traps inside Modal and Accept Contract dialog", async ({
    page,
    sft,
  }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sft.ready();
    await launchCampaign(page);
    await dismissDialogues(page);
    await page.keyboard.press("Tab");
    await page.waitForTimeout(300);
    expect(await ringCount(page)).toBe(1);

    // Modal trap: SettingsPanel (display tab).
    await page.evaluate(() =>
      (window as unknown as QA).__SFT_GAME?.scene
        .getScene("GameHUDScene")
        ?.toggleSettingsPanel("display"),
    );
    await page.waitForTimeout(500);
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(120);
      expect(await ringCount(page)).toBe(1);
    }
    await page.evaluate(() =>
      (window as unknown as QA).__SFT_GAME?.scene
        .getScene("GameHUDScene")
        ?.toggleSettingsPanel("display"),
    );
    await page.waitForTimeout(300);

    // Accept Contract? trap via SceneUiDirector layer.
    await switchContent(page, "ContractsScene");
    const opened = await page.evaluate(() => {
      const scene = (window as unknown as QA).__SFT_GAME?.scene.getScene(
        "ContractsScene",
      ) as any;
      const state = (window as unknown as QA).__sft?.state<any>();
      const available = (state?.contracts ?? []).find(
        (c: any) =>
          c.status === "available" ||
          c.status === 0 ||
          c.status === "Available",
      );
      if (!scene || !available) return false;
      scene.selectedAvailableId = available.id;
      scene.confirmAcceptContract();
      return true;
    });
    expect(opened).toBe(true);
    await page.waitForFunction(
      () =>
        (window as unknown as QA).__sft
          ?.modalStack()
          .some((m) => m.key === "accept-contract") ?? false,
      undefined,
      { timeout: 15_000 },
    );
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(120);
      expect(await ringCount(page)).toBe(1);
      expect(
        await page.evaluate(
          () =>
            (window as unknown as QA).__sft
              ?.modalStack()
              .some((m) => m.key === "accept-contract") ?? false,
        ),
      ).toBe(true);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  });
});
