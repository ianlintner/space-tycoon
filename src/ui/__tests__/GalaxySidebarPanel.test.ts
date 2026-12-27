import { describe, it, expect, afterEach } from "vitest";
import { mountComponent } from "../../../packages/spacebiz-ui/src/__tests__/_harness/index.ts";
import type { MountedComponent } from "../../../packages/spacebiz-ui/src/__tests__/_harness/index.ts";
import { GalaxySidebarPanel } from "../GalaxySidebarPanel.ts";
import type { GalaxySidebarData } from "../GalaxySidebarPanel.ts";

function makeData(
  overrides: Partial<GalaxySidebarData> = {},
): GalaxySidebarData {
  return {
    systemCount: 12,
    empireCount: 3,
    hyperlaneCount: 18,
    playerEmpireName: "Player Empire",
    empires: [
      {
        id: "e1",
        name: "Solaris",
        color: 0xff0000,
        systemCount: 5,
        tariffRate: 0.12,
        accessible: true,
      },
      {
        id: "e2",
        name: "Drax",
        color: 0x00ff00,
        systemCount: 4,
        tariffRate: 0.18,
        accessible: false,
      },
      {
        id: "e3",
        name: "Zenthari",
        color: 0x0000ff,
        systemCount: 3,
        tariffRate: 0.05,
        accessible: true,
      },
    ],
    ...overrides,
  };
}

describe("GalaxySidebarPanel", () => {
  let mounted: MountedComponent<GalaxySidebarPanel> | undefined;

  afterEach(() => {
    mounted?.destroy();
    mounted = undefined;
  });

  it("populates stat lines and one row per empire when setData is called", async () => {
    mounted = await mountComponent(
      (scene) =>
        new GalaxySidebarPanel(scene, { x: 0, y: 0, width: 240, height: 600 }),
    );
    const panel = mounted.component;
    panel.setSidebarData(makeData());

    // The container holds: bg + title + 4 stat labels + player name line
    // + companies header + empires header + (1 swatch + 1 text + 1 stats) per visible empire row.
    const childCount = panel.list.length;
    // 1 (bg) + 1 (title) + 4 (stats) + 1 (player name) + 2 headers = 9 chrome
    // 3 empires * 3 row objects = 9 dynamic
    expect(childCount).toBe(9 + 9);
  }, 15000);

  it("renders a long player empire name in full, without char-count truncation", async () => {
    mounted = await mountComponent(
      (scene) =>
        new GalaxySidebarPanel(scene, { x: 0, y: 0, width: 240, height: 600 }),
    );
    const name = "The United Drift Confederacy of Outer Systems";
    mounted.component.setSidebarData(makeData({ playerEmpireName: name }));
    const rendered = mounted.component.list
      .filter((o) => "text" in o && typeof o.text === "string")
      .map((o) => (o as unknown as { text: string }).text)
      .join("\n");
    expect(rendered.replace(/\n/g, " ")).toContain(name);
    expect(rendered).not.toContain("…");
  }, 15000);

  it("setSize re-flows the row clamp so a small height shows fewer rows", async () => {
    mounted = await mountComponent(
      (scene) =>
        new GalaxySidebarPanel(scene, { x: 0, y: 0, width: 240, height: 600 }),
    );
    const panel = mounted.component;
    panel.setSidebarData(makeData());
    const fullChildCount = panel.list.length;

    // Shrink to a height that only fits one or two empire rows.
    panel.setSize(240, 160);
    const shrunkChildCount = panel.list.length;

    expect(shrunkChildCount).toBeLessThan(fullChildCount);
  }, 15000);

  it("setData replaces previous empire rows in place", async () => {
    mounted = await mountComponent(
      (scene) =>
        new GalaxySidebarPanel(scene, { x: 0, y: 0, width: 240, height: 600 }),
    );
    const panel = mounted.component;
    panel.setSidebarData(makeData());
    const beforeCount = panel.list.length;

    // Replace with a single-empire dataset.
    panel.setSidebarData(
      makeData({
        empireCount: 1,
        empires: [
          {
            id: "e1",
            name: "Solo",
            color: 0xffffff,
            systemCount: 12,
            tariffRate: 0.1,
            accessible: true,
          },
        ],
      }),
    );
    const afterCount = panel.list.length;

    expect(afterCount).toBeLessThan(beforeCount);
    // 8 chrome + 3 dynamic for the single row = 11
    expect(afterCount).toBe(12);
  }, 15000);

  it("renders the company legend and fires the click callback", async () => {
    mounted = await mountComponent(
      (scene) =>
        new GalaxySidebarPanel(scene, { x: 0, y: 0, width: 240, height: 600 }),
    );
    const panel = mounted.component;
    const clicks: string[] = [];
    panel.setSidebarData(
      makeData({
        companies: [
          {
            id: "player",
            name: "You",
            color: 0xffe89a,
            rank: 1,
            routeCount: 1,
            isPlayer: true,
          },
          {
            id: "ai-1",
            name: "Rival One",
            color: 0xff7060,
            rank: 2,
            routeCount: 3,
            isPlayer: false,
          },
        ],
        activeCompanyId: "ai-1",
        onCompanyClick: (id) => clicks.push(id),
      }),
    );
    const texts = panel.list
      .filter((o) => "text" in o && typeof o.text === "string")
      .map((o) => (o as unknown as { text: string }).text);
    expect(texts).toContain("COMPANIES");
    expect(texts).toContain("★ You\n#1 · 1 route");
    expect(
      texts.some(
        (t) =>
          t.includes("Rival One") && t.includes("#2") && t.includes("3 routes"),
      ),
    ).toBe(true);
    const row = panel.list.find(
      (o) =>
        "text" in o &&
        typeof o.text === "string" &&
        o.text.includes("Rival One"),
    ) as unknown as { emit: (event: string) => void };
    row.emit("pointerdown");
    expect(clicks).toEqual(["ai-1"]);
  }, 15000);

  it("setSize updates the background rectangle dimensions", async () => {
    mounted = await mountComponent(
      (scene) =>
        new GalaxySidebarPanel(scene, { x: 0, y: 0, width: 240, height: 600 }),
    );
    const panel = mounted.component;
    panel.setSize(320, 400);
    const bg = panel.list[0] as unknown as { width: number; height: number };
    expect(bg.width).toBe(320);
    expect(bg.height).toBe(400);
  }, 15000);

  it("keeps the company legend inside the panel at any height", async () => {
    mounted = await mountComponent(
      (scene) =>
        new GalaxySidebarPanel(scene, { x: 0, y: 0, width: 240, height: 600 }),
    );
    const panel = mounted.component;
    panel.setSidebarData(
      makeData({
        companies: ["player", "ai-0", "ai-1", "ai-2"].map((id, i) => ({
          id,
          name: `Company ${id}`,
          color: 0xffffff,
          rank: i + 1,
          routeCount: i,
          isPlayer: id === "player",
        })),
      }),
    );
    for (let height = 600; height >= 180; height -= 14) {
      panel.setSize(240, height);
      for (const o of panel.list) {
        const t = o as unknown as {
          text?: string;
          visible: boolean;
          y: number;
          height: number;
        };
        const legend = t.text === "EMPIRES" || /\n#\d/.test(t.text ?? "");
        if (!legend || !t.visible) continue;
        expect(t.y + t.height, `${t.text} at ${height}`).toBeLessThanOrEqual(
          height,
        );
      }
    }
  }, 15000);
});
