import { test, expect, type Page } from "@playwright/test";

/**
 * Phone-landscape touch targets, measured the way a finger meets them: the
 * interactive hit zones on the live display list, scaled by the Phaser FIT
 * factor. Every step is a real touchscreen tap, so a control that is covered
 * or mis-sized fails here the same way it fails a player.
 */
test.use({ video: "off", hasTouch: true, isMobile: true });

interface Zone {
  scene: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

/** What to aim at: a visible text, a registered widget id, or a nav icon. */
type Aim =
  | { text: string }
  | { startsWith: string }
  | { testId: string }
  | { icon: string };

/**
 * The page-side lookup: find the aim point, then every enabled, visible hit
 * zone (in CSS px) that contains it. The smallest is the control itself; the
 * larger ones are panels and overlays behind it.
 */
const locate = (page: Page, aim: Aim) =>
  page.evaluate((aim) => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const game = window.__SFT_GAME as any;
    const canvas = game.canvas.getBoundingClientRect();
    const k = canvas.width / game.scale.gameSize.width;
    const zones: Zone[] = [];
    let point: Point | null = null;
    const css = (x: number, y: number): Point => ({
      x: canvas.x + x * k,
      y: canvas.y + y * k,
    });
    const centreOf = (o: any): Point => {
      const b = o.getBounds();
      return css(b.x + b.width / 2, b.y + b.height / 2);
    };
    const walk = (scene: string, nodes: any[]) => {
      for (const o of nodes) {
        if (!o.visible || o.alpha === 0) {
          // Invisible art may still carry input (transparent hit rectangles).
          if (!(o.visible && o.input)) continue;
        }
        const matches =
          ("text" in aim && o.text === aim.text) ||
          ("startsWith" in aim &&
            typeof o.text === "string" &&
            o.text.startsWith(aim.startsWith)) ||
          ("icon" in aim && o.texture?.key === aim.icon);
        if (matches) {
          point = centreOf(o);
          (window as any).__aimed = o;
        }
        const area = o.input?.enabled ? o.input.hitArea : null;
        if (area && typeof area.width === "number") {
          const m = o.getWorldTransformMatrix();
          const x = m.tx + (area.x - (o.displayOriginX ?? 0)) * m.scaleX;
          const y = m.ty + (area.y - (o.displayOriginY ?? 0)) * m.scaleY;
          const at = css(x, y);
          zones.push({
            scene,
            ...at,
            width: area.width * m.scaleX * k,
            height: area.height * m.scaleY * k,
          });
        }
        if (o.list) walk(scene, o.list);
      }
    };
    // Later scenes render above earlier ones, so their aim point wins.
    for (const s of game.scene.getScenes(true)) {
      walk(s.scene.key, s.children.list);
    }
    if ("testId" in aim) {
      const w = window
        .__sft!.list()
        .find((w) => w.testId === aim.testId && w.visible);
      if (w?.bounds) {
        point = css(
          w.bounds.x + w.bounds.width / 2,
          w.bounds.y + w.bounds.height / 2,
        );
      }
    }
    if (!point) return null;
    const p: Point = point;
    const hits = zones
      .filter(
        (z) =>
          p.x >= z.x &&
          p.x <= z.x + z.width &&
          p.y >= z.y &&
          p.y <= z.y + z.height,
      )
      .sort((a, b) => a.width * a.height - b.width * b.height);
    return { point: p, zone: hits[0] ?? null };
  }, aim);

const describeAim = (aim: Aim): string => JSON.stringify(aim);

const present = async (page: Page, aim: Aim): Promise<boolean> =>
  !!(await locate(page, aim))?.zone;

/** Wait until the control is on screen and has stopped moving. */
async function settle(page: Page, aim: Aim) {
  let last = "";
  let found: Awaited<ReturnType<typeof locate>> = null;
  await expect
    .poll(
      async () => {
        found = await locate(page, aim);
        const now = JSON.stringify(found);
        const still = !!found?.zone && now === last;
        last = now;
        return still;
      },
      { message: `${describeAim(aim)} is tappable`, timeout: 90_000 },
    )
    .toBe(true);
  return found!;
}

/** Real finger tap; `name` also asserts the 44 CSS px minimum on the zone. */
async function tap(page: Page, aim: Aim, name?: string): Promise<void> {
  const { point, zone } = await settle(page, aim);
  if (name) expectFingerSized(name, zone!);
  await page.touchscreen.tap(point.x, point.y);
}

function expectFingerSized(name: string, zone: Zone): void {
  // FIT scaling leaves sub-pixel rounding on an exact 44 px zone.
  expect
    .soft(Math.round(zone.width), `${name}: hit width`)
    .toBeGreaterThanOrEqual(44);
  expect
    .soft(Math.round(zone.height), `${name}: hit height`)
    .toBeGreaterThanOrEqual(44);
}

/** True once the object last aimed at by text has left the screen. */
const aimedIsGone = (page: Page) =>
  page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    let o = (window as any).__aimed;
    if (!o.scene || !o.scene.sys.isActive()) return true;
    for (; o; o = o.parentContainer) if (!o.visible) return true;
    return false;
  });

/** Tap a dialog button and require that the tap actually dismissed it. */
async function dismiss(page: Page, aim: Aim, name: string): Promise<void> {
  await tap(page, aim, name);
  await expect
    .poll(() => aimedIsGone(page), {
      message: `${name} dismisses its dialog`,
      timeout: 60_000,
    })
    .toBe(true);
}

async function measure(page: Page, aim: Aim, name: string): Promise<void> {
  expectFingerSized(name, (await settle(page, aim)).zone!);
}

const state = (page: Page) =>
  page.evaluate(
    () =>
      window.__sft!.state() as {
        turn: number;
        phase: string;
        activeRoutes: unknown[];
      },
  );

const activeScenes = (page: Page) =>
  page.evaluate(() => window.__sft!.currentScene().active);

/** Buttons that advance story dialogs, in the order a player would meet them. */
const DISMISSERS: Array<[Aim, string]> = [
  [{ text: "Continue  ▶" }, "dialogue Continue"],
  [{ text: "Choose" }, "dialogue Choose"],
  [{ startsWith: "Continue to " }, "report Continue"],
  [{ text: "OK" }, "modal OK"],
];

/**
 * Tap through dialogs until `done`. Each dialog button is measured before it
 * is tapped; `seen` records which kinds the player actually met.
 */
async function clearDialogs(
  page: Page,
  done: () => Promise<boolean>,
  seen: Set<string>,
): Promise<void> {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    let tapped = false;
    for (const [aim, name] of DISMISSERS) {
      if (!(await present(page, aim))) continue;
      await dismiss(page, aim, name);
      seen.add(name);
      tapped = true;
      break;
    }
    if (!tapped && (await done())) return;
    await page.waitForTimeout(400);
  }
  const texts = await page.evaluate(() =>
    window.__sft!.list().map((w) => `${w.testId}:${w.visible}`),
  );
  throw new Error(
    `dialogs never cleared; scenes=${await activeScenes(page)} widgets=${texts}`,
  );
}

test("finger-sized controls across setup, first route and two quarters", async ({
  page,
}) => {
  test.setTimeout(600_000);
  // Set the viewport here rather than in test.use: some Playwright configs
  // disallow a project-level `viewport` override.
  await page.setViewportSize({ width: 750, height: 342 });
  await page.goto("/?play=1&debug=1");
  await page.waitForFunction(
    () =>
      window.__sft?.currentScene().active.includes("GalaxySetupScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );

  // ── Setup choices ──
  await measure(page, { text: "◀" }, "previous portrait");
  await measure(page, { text: "▶" }, "next portrait");
  await measure(page, { text: "Randomize" }, "Randomize");
  for (const preset of ["SPRINT", "QUICK", "STANDARD", "EPIC"]) {
    await measure(page, { text: preset }, `${preset} length`);
  }
  await measure(page, { text: "Spiral" }, "Shape dropdown");
  const names = [
    "Stellar Shipping Co.",
    "Nova Freight Lines",
    "Cosmic Haulers",
    "Galaxy Express",
    "Deep Space Transport",
  ];
  let company = "";
  for (const n of names) {
    if (await present(page, { text: n })) company = n;
  }
  expect(company, "company name is tappable").not.toBe("");
  await measure(page, { text: company }, "company name");

  // Tick and untick the tutorial box: the taps must land, and the run keeps
  // the tutorial so its dialogue Continue is measured too.
  const checkbox = await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const game = window.__SFT_GAME as any;
    const canvas = game.canvas.getBoundingClientRect();
    const k = canvas.width / game.scale.gameSize.width;
    const zone = game.scene.getScene("GalaxySetupScene").tutorialCheckHit;
    return {
      scene: "GalaxySetupScene",
      x: canvas.x + zone.x * k,
      y: canvas.y + zone.y * k,
      width: zone.input.hitArea.width * k,
      height: zone.input.hitArea.height * k,
    };
  });
  expectFingerSized("tutorial skip", checkbox);
  const skipped = () =>
    page.evaluate(() => !!localStorage.getItem("sft-tutorial-disabled"));
  const initially = await skipped();
  // Near the corner of the zone, well outside the 16 px art.
  const corner = { x: checkbox.x + 4, y: checkbox.y + 4 };
  await page.touchscreen.tap(corner.x, corner.y);
  await expect.poll(skipped).toBe(!initially);
  await page.touchscreen.tap(corner.x, corner.y);
  await expect.poll(skipped).toBe(initially);

  await tap(page, { testId: "btn-launch" }, "Launch");

  // ── First HUD ──
  const seen = new Set<string>();
  await expect
    .poll(async () => await activeScenes(page), { timeout: 90_000 })
    .toContain("GameHUDScene");
  // The next-step prompt only shows over the galaxy map, so measure it before
  // the tutorial moves on to Routes.
  const promptPx = () =>
    page.evaluate(() => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const game = window.__SFT_GAME as any;
      const k =
        game.canvas.getBoundingClientRect().width / game.scale.gameSize.width;
      const label = game.scene.getScene("GameHUDScene").actionPromptLabel;
      return label?.visible
        ? Math.round(parseFloat(label.style.fontSize) * label.scaleY * k)
        : 0;
    });
  await expect
    .poll(promptPx, { message: "next-step prompt CSS px", timeout: 30_000 })
    .toBeGreaterThanOrEqual(12);
  await measure(page, { testId: "btn-end-turn" }, "End Turn, quarter 1");

  // The tutorial opens a beat after the HUD; answer its two choice dialogs
  // explicitly. "I'll pick one" leaves the first route to the player.
  for (const choice of ["Let's go!", "I'll pick one"]) {
    await measure(page, { text: choice }, `tutorial "${choice}"`);
    await dismiss(page, { text: choice }, `tutorial "${choice}"`);
  }

  // ── First route ──
  // The tutorial opened Routes itself; restarting scenes here would drop it.
  await expect
    .poll(async () => await activeScenes(page), { timeout: 90_000 })
    .toContain("RoutesScene");
  // The row's live input rectangle (enabled, clipped to its frame), not art.
  const rowAim = async (table: "finderTable" | "routeTable") => {
    const read = () =>
      page.evaluate((table) => {
        /* eslint-disable @typescript-eslint/no-explicit-any */
        const game = window.__SFT_GAME as any;
        const canvas = game.canvas.getBoundingClientRect();
        const k = canvas.width / game.scale.gameSize.width;
        const row = game.scene
          .getScene("RoutesScene")
          [
            table
          ]?.bodyContainer.list.find((o: any) => o.getData?.("rowIndex") === 0);
        if (!row?.visible || !row.input?.enabled) return null;
        const area = row.input.hitArea;
        const m = row.getWorldTransformMatrix();
        return {
          scene: "RoutesScene",
          x: canvas.x + (m.tx + area.x - row.displayOriginX) * k,
          y: canvas.y + (m.ty + area.y - row.displayOriginY) * k,
          width: area.width * k,
          height: area.height * k,
        };
      }, table);
    await expect.poll(read, { timeout: 60_000 }).not.toBeNull();
    return (await read())!;
  };
  const finderRow = await rowAim("finderTable");
  expectFingerSized("finder row", finderRow);

  // The enlarged zones of neighbouring route filters must not intersect.
  const filters = await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const scene = (window.__SFT_GAME as any).scene.getScene("RoutesScene");
    const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
    const walk = (nodes: any[]) => {
      for (const o of nodes) {
        const bg = o.list?.[0];
        if (o.visible && Array.isArray(o.options) && bg?.input?.enabled) {
          const m = bg.getWorldTransformMatrix();
          const area = bg.input.hitArea;
          boxes.push({
            x: m.tx + area.x - bg.displayOriginX,
            y: m.ty + area.y - bg.displayOriginY,
            w: area.width,
            h: area.height,
          });
        }
        if (o.list) walk(o.list);
      }
    };
    walk(scene.children.list);
    const overlapping: string[] = [];
    boxes.forEach((a, i) => {
      boxes.slice(i + 1).forEach((b, j) => {
        if (
          a.x < b.x + b.w &&
          b.x < a.x + a.w &&
          a.y < b.y + b.h &&
          b.y < a.y + a.h
        ) {
          overlapping.push(`${i}/${i + 1 + j}`);
        }
      });
    });
    return { count: boxes.length, overlapping };
  });
  expect(filters.count, "all route filters measured").toBeGreaterThanOrEqual(4);
  expect(filters.overlapping, "filter hit zones do not overlap").toEqual([]);
  await page.touchscreen.tap(
    finderRow.x + finderRow.width / 2,
    finderRow.y + finderRow.height / 2,
  );
  await tap(page, { testId: "btn-create-route-enter" }, "Create Route");
  await expect
    .poll(async () => (await state(page)).activeRoutes.length, {
      timeout: 60_000,
    })
    .toBe(1);
  // Rex congratulates the player on the first route they made themselves; his
  // message sits on top of the "Route Created!" dialog, so it goes first.
  await dismiss(page, { text: "Continue  ▶" }, "dialogue Continue");
  seen.add("dialogue Continue");
  await dismiss(page, { text: "OK" }, "route created OK");

  await tap(page, { startsWith: "⚓ Active Routes" });
  const routeRow = await rowAim("routeTable");
  expectFingerSized("active route row", routeRow);
  await page.touchscreen.tap(
    routeRow.x + routeRow.width / 2,
    routeRow.y + routeRow.height / 2,
  );

  // ── Two quarters ──
  await page.evaluate(() => window.__sft!.goToScene("GameHUDScene"));
  for (const quarter of [1, 2]) {
    await clearDialogs(
      page,
      () => present(page, { testId: "btn-end-turn" }),
      seen,
    );
    await measure(
      page,
      { testId: "btn-end-turn" },
      `End Turn, quarter ${quarter}`,
    );
    // A story dialog can open just as the finger lands and take the tap. As a
    // player would, close it and press End Turn again.
    await expect(async () => {
      await clearDialogs(page, async () => true, seen);
      if (!(await present(page, { text: "Skip" }))) {
        await tap(page, { testId: "btn-end-turn" });
      }
      await expect
        .poll(() => present(page, { text: "Skip" }), { timeout: 15_000 })
        .toBe(true);
    }).toPass({ timeout: 180_000 });
    await tap(page, { text: "Skip" }, `playback Skip, quarter ${quarter}`);
    await dismiss(
      page,
      { startsWith: "Continue to " },
      `report Continue, quarter ${quarter}`,
    );
    seen.add("report Continue");
    await expect
      .poll(async () => await activeScenes(page), { timeout: 60_000 })
      .not.toContain("TurnReportScene");
    await expect
      .poll(async () => (await state(page)).turn, { timeout: 120_000 })
      .toBe(quarter + 1);
  }

  expect([...seen], "both kinds of Continue were tapped").toEqual(
    expect.arrayContaining(["dialogue Continue", "report Continue"]),
  );
});

/** Every hit zone and option of a game that was resized from desktop. */
test("dropdowns, tables and actions follow a desktop to phone resize", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const phone = { width: 750, height: 342 };
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/?play=1&debug=1");
  await page.waitForFunction(
    () =>
      window.__sft?.currentScene().active.includes("GalaxySetupScene") ?? false,
    undefined,
    { timeout: 90_000 },
  );
  await settle(page, { text: "Spiral" });
  await page.setViewportSize(phone);
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (window.__SFT_GAME as any).scale.gameSize.height as number,
        ),
      { timeout: 30_000 },
    )
    .toBeLessThan(600);

  // The trigger created at desktop size is finger-sized now.
  await tap(page, { text: "Spiral" }, "Shape dropdown");
  for (const option of ["Spiral", "Elliptical", "Ring", "Irregular"]) {
    const { point, zone } = await settle(page, { text: option });
    expectFingerSized(`Shape ${option}`, zone!);
    expect(point.y, `${option} is on screen`).toBeLessThan(phone.height);
  }
  await tap(page, { text: "Irregular" }, "last Shape option");
  await settle(page, { text: "Irregular" });

  await tap(page, { testId: "btn-launch" }, "Launch");
  await expect
    .poll(async () => await activeScenes(page), { timeout: 90_000 })
    .toContain("GameHUDScene");

  // Routes: open at desktop size, then turn into the phone.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => window.__sft!.goToScene("RoutesScene"));
  await expect
    .poll(async () => await activeScenes(page), { timeout: 90_000 })
    .toContain("RoutesScene");
  await page.setViewportSize(phone);

  const routes = () =>
    page.evaluate(() => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const game = window.__SFT_GAME as any;
      const scene = game.scene.getScene("RoutesScene");
      const k =
        game.canvas.getBoundingClientRect().width / game.scale.gameSize.width;
      const screen = game.scale.gameSize;
      const dropdowns = scene.finderFilters.filter((f: any) => f.options);
      // Open each menu in turn and collect its option rectangles.
      const menus = dropdowns.map((d: any) => {
        d.openDropdown();
        const rows = [...d.optionBgsMap.values()].map((o: any) => ({
          h: o.input.hitArea.height * k,
          onScreen:
            o.x >= 0 &&
            o.y >= 0 &&
            o.x + o.width <= screen.width &&
            o.y + o.height <= screen.height,
        }));
        const result = {
          trigger: d.bg.input.hitArea.height * k,
          options: d.options.length,
          rows,
        };
        d.closeDropdown();
        return result;
      });
      const actions = scene.activeButtons.map(
        (b: any) => b.y + b.height <= screen.height,
      );
      return { short: screen.height < 600, menus, actions };
    });
  await expect.poll(async () => (await routes()).short).toBe(true);
  const { menus, actions } = await routes();
  expect(menus).toHaveLength(4);
  for (const menu of menus) {
    expect(Math.round(menu.trigger)).toBeGreaterThanOrEqual(44);
    expect(menu.rows).toHaveLength(menu.options);
    for (const row of menu.rows) {
      expect(Math.round(row.h)).toBeGreaterThanOrEqual(44);
      expect(row.onScreen).toBe(true);
    }
  }
  expect(actions, "Active Routes actions on screen").toEqual([
    true,
    true,
    true,
    true,
  ]);
});
