import { describe, expect, it, vi } from "vitest";
import { TurnReportScene } from "../TurnReportScene.ts";

type Methods = Record<string, (...args: unknown[]) => unknown>;
const real = TurnReportScene.prototype as unknown as Methods;

const layout = { mainContentLeft: 250, mainContentWidth: 900 };

function makeReport(activeTab: string) {
  const visible = { card: true };
  const report: Record<string, unknown> = {
    activeTab,
    standingsFits: false,
    standingsRows: [{}, {}, {}, {}],
    plNetRowY: 140,
    standingsCard: {
      setVisible: (v: boolean) => {
        visible.card = v;
      },
      setPosition: vi.fn(),
    },
    standingsBg: { setSize: vi.fn() },
    tabBgs: {},
    tabLabels: {},
    syncStandingsVisibility: real.syncStandingsVisibility,
    relayoutStandingsCard: real.relayoutStandingsCard,
    setActiveTab: real.setActiveTab,
  };
  return {
    visible,
    resize: (panelH: number) =>
      (report.relayoutStandingsCard as (...a: unknown[]) => void)(
        layout,
        80,
        panelH,
        80 + panelH - 44,
      ),
    openTab: (tab: string) => (report.setActiveTab as (t: string) => void)(tab),
  };
}

describe("Race Standings card visibility", () => {
  it("does not reappear over another tab when the window is resized", () => {
    const r = makeReport("routes");
    r.resize(580);
    expect(r.visible.card).toBe(false);
    r.openTab("financials");
    expect(r.visible.card).toBe(true);
  });

  it("stays hidden on Financials while the panel is too short for it", () => {
    const r = makeReport("financials");
    r.resize(260);
    expect(r.visible.card).toBe(false);
    r.openTab("routes");
    r.openTab("financials");
    expect(r.visible.card).toBe(false);
    r.resize(580);
    expect(r.visible.card).toBe(true);
  });
});
