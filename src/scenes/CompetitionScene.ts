import * as Phaser from "phaser";
import { gameStore } from "../data/GameStore.ts";
import type { AICompany } from "../data/types.ts";
import {
  getTheme,
  DataTable,
  ScrollFrame,
  GlassPanel,
  PortraitPanel,
  TabGroup,
  StandingsGraph,
  createStarfield,
  getLayout,
  attachReflowHandler,
  Button,
  GROUP_TAB_STRIP_HEIGHT,
} from "../ui/index.ts";
import { rankCompanies } from "../game/scoring/ScoreCalculator.ts";
import { formatRankDelta } from "../game/scoring/Standings.ts";
import {
  getIntelTier,
  buildRivalView,
  getNextIntelUnlockDescription,
} from "../game/intel/IntelLevel.ts";
import type { IntelTier } from "../game/intel/IntelLevel.ts";
import { getRouteScope } from "../game/routes/RouteManager.ts";
import { getCapacityCostForScope } from "../game/fleet/CapacityManager.ts";
import {
  buildStandingsData,
  type StandingsMetric,
} from "../game/standingsHistory.ts";

function formatCash(n: number): string {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(Math.round(n));
  return sign + "§" + abs.toLocaleString("en-US");
}

function personalityLabel(p: string): string {
  switch (p) {
    case "aggressiveExpander":
      return "Aggressive";
    case "steadyHauler":
      return "Steady";
    case "cherryPicker":
      return "Cherry Picker";
    default:
      return p;
  }
}

export function personalitySummary(p: string): string {
  switch (p) {
    case "aggressiveExpander":
      return "Expands fast, grabs routes";
    case "steadyHauler":
      return "Steady routes and contracts";
    case "cherryPicker":
      return "Only the most profitable routes";
    default:
      return personalityLabel(p);
  }
}

export class CompetitionScene extends Phaser.Scene {
  private portrait!: PortraitPanel;
  private contentPanel!: GlassPanel;
  private tabGroup!: TabGroup;
  private table!: DataTable;
  private intelTier: IntelTier = 0;
  private tableFrame: ScrollFrame | null = null;
  private standingsGraph: StandingsGraph | null = null;
  private hasAnimatedStandings = false;
  private standingsArea: { x: number; y: number; w: number; h: number } | null =
    null;
  private intelBanner: Phaser.GameObjects.Text | null = null;
  private researchButton: Button | null = null;
  private showOnMapButton: Button | null = null;
  private selectedCompanyId: string | null = null;
  private selectedIsPlayer = false;
  private lastSelectionId: string | null = null;
  private lastCompanies: AICompany[] = [];
  /** Footer reserved below the profile panel for the Show on Map button. */
  private static readonly PROFILE_FOOTER_RESERVE = 56;

  constructor() {
    super({ key: "CompetitionScene" });
  }

  create(): void {
    const theme = getTheme();
    const L = getLayout();

    createStarfield(this);

    const state = gameStore.getState();
    const companies = state.aiCompanies;
    const empires = state.galaxy.empires;
    const empireMap = new Map(empires.map((e) => [e.id, e]));

    // Determine player's intel tier (gates what rival data is visible)
    this.intelTier = getIntelTier(state);

    // Sidebar portrait
    // Shorten the profile panel by the footer reserve so PortraitPanel
    // caps its stat rows inside the panel and the Show on Map button
    // below it can never cover Cash/Status (or a wrapped CEO name).
    this.portrait = new PortraitPanel(this, {
      x: L.sidebarLeft,
      y: L.contentTop,
      width: L.sidebarWidth,
      height: Math.max(
        0,
        L.contentHeight - CompetitionScene.PROFILE_FOOTER_RESERVE,
      ),
    });

    const activeCount = companies.filter((c) => !c.bankrupt).length;

    // Show intel unlock hint if not at max tier
    const intelHint = getNextIntelUnlockDescription(this.intelTier);
    const sidebarStats: { label: string; value: string }[] = [
      { label: "Active", value: String(activeCount) },
      { label: "Bankrupt", value: String(companies.length - activeCount) },
      {
        label: "Intel Tier",
        value: `${this.intelTier}/4`,
      },
    ];
    if (intelHint) {
      sidebarStats.push({ label: "Next Intel", value: intelHint.slice(0, 30) });
    }

    this.portrait.updatePortrait("company", 0, "Competition", sidebarStats);

    // Content panel
    this.contentPanel = new GlassPanel(this, {
      x: L.mainContentLeft,
      y: L.contentTop,
      width: L.mainContentWidth,
      height: L.contentHeight,
      title: "AI Companies",
    });
    const content = this.contentPanel.getContentArea();
    const absX = L.mainContentLeft + content.x;
    const absY = L.contentTop + content.y;

    // Build table rows — use intel-gated views, sorted by live rank.
    const rankings = rankCompanies(state);
    const playerRank = rankings.find((r) => r.isPlayer);
    // rankHistory is appended by TurnSimulator with the just-completed
    // quarter's rank, so at(-1) is the CURRENT quarter (equal to the live
    // rank at planning time). The delta baseline is the preceding
    // snapshot, at(-2) — same as TurnReportScene.
    const prevRank = state.rankHistory?.at(-2);
    const rows = rankings
      .map((rank) => {
        if (rank.isPlayer) {
          const playerDelta =
            prevRank !== undefined && playerRank
              ? formatRankDelta(prevRank, playerRank.rank)
              : "";
          const playerUsedCapacity = state.activeRoutes
            .filter((r) => !r.paused)
            .reduce(
              (sum, r) =>
                sum + getCapacityCostForScope(getRouteScope(r, state)),
              0,
            );
          return {
            companyId: "player",
            rank: rank.rank === 1 ? `👑 #1` : `#${rank.rank}`,
            delta: playerDelta || "—",
            name: `${state.companyName} (You)`,
            empire: "—",
            personality: "You",
            cash: formatCash(state.cash),
            // Routes counts all owned routes (incl. paused), matching the
            // rival routeCount in buildRivalView; Capacity above counts
            // only unpaused routes, matching the T3 usedCapacity basis.
            routes: state.activeRoutes.length,
            fleet: playerUsedCapacity,
            status: "Active",
          };
        }
        const company = companies.find((c) => c.id === rank.companyId);
        if (!company) return null;
        const empire = empireMap.get(company.empireId);
        const view = buildRivalView(
          company,
          this.intelTier,
          rank.rank,
          rank.score,
          state,
        );
        return {
          companyId: company.id,
          rank: rank.rank === 1 ? `👑 #1` : `#${rank.rank}`,
          delta: "—",
          name: company.name,
          empire: empire?.name ?? "Unknown",
          personality: personalityLabel(company.personality),
          cash: view.cash !== undefined ? formatCash(view.cash) : "🔒 T4",
          routes: view.routeCount !== undefined ? view.routeCount : "🔒 T0",
          fleet: view.usedCapacity !== undefined ? view.usedCapacity : "🔒 T3",
          status: company.bankrupt ? "Bankrupt" : "Active",
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const statusColorFn = (value: unknown): number | null => {
      return value === "Bankrupt" ? theme.colors.loss : theme.colors.profit;
    };

    // Tab strip — Companies | Standings — sits above the table/graph view.
    const tabHeight = theme.button.height;
    this.tabGroup = new TabGroup(this, {
      x: absX,
      y: absY,
      width: Math.min(360, content.width),
      tabHeight,
      tabs: [
        { label: "Companies", content: this.add.container(0, 0) },
        { label: "Standings", content: this.add.container(0, 0) },
      ],
    });

    const viewTop = absY + tabHeight + 8;
    const viewHeight = content.height - tabHeight - this.footerReserve();
    this.standingsArea = {
      x: absX,
      y: viewTop,
      w: content.width,
      h: viewHeight,
    };

    const tableFrame = new ScrollFrame(this, {
      x: absX,
      y: viewTop,
      width: content.width,
      height: viewHeight,
    });
    this.tableFrame = tableFrame;
    this.table = new DataTable(this, {
      x: 0,
      y: 0,
      width: content.width,
      height: viewHeight,
      contentSized: true,
      autoFocus: true,
      columns: [
        { key: "rank", label: "Rank", width: 56 },
        { key: "delta", label: "Δ", width: 40, align: "center" },
        {
          key: "name",
          label: "Company",
          width: 150,
          colorFn: (v: unknown) =>
            typeof v === "string" && v.endsWith("(You)")
              ? theme.colors.accent
              : null,
        },
        { key: "empire", label: "Empire", width: 120 },
        { key: "personality", label: "Style", width: 95 },
        {
          key: "cash",
          label: this.intelTier >= 4 ? "Cash" : "Cash (T4)",
          width: 85,
          align: "right",
        },
        { key: "routes", label: "Routes", width: 65, align: "right" },
        {
          key: "fleet",
          label: this.intelTier >= 3 ? "Capacity" : "Capacity (T3)",
          width: 90,
          align: "right",
        },
        { key: "status", label: "Status", width: 72, colorFn: statusColorFn },
      ],
      onRowSelect: (_rowIdx: number, rowData: Record<string, unknown>) => {
        this.updatePortraitForCompany(
          rowData["companyId"] as string,
          companies,
        );
      },
    });
    // Create Show on Map BEFORE setRows(): setRows auto-selects row 0 and
    // fires onRowSelect, which must be able to enable this button.
    // Anchored to the bottom of the sidebar profile panel.
    this.showOnMapButton = new Button(this, {
      x: L.sidebarLeft + 12,
      y: L.contentTop + L.contentHeight - 52,
      autoWidth: true,
      label: "Show on Map",
      testId: "rivals-show-on-map",
      disabled: true,
      onClick: () => {
        if (!this.selectedCompanyId || this.selectedIsPlayer) return;
        (
          this.scene.get("GameHUDScene") as unknown as {
            switchContentScene: (
              n: string,
              d?: Record<string, unknown>,
            ) => void;
          }
        ).switchContentScene("GalaxyMapScene", {
          filterCompanyId: this.selectedCompanyId,
        });
      },
    });
    tableFrame.setContent(this.table);
    this.table.setRows(rows);
    // setRows fired onRowSelect for row 0; re-sync in case it raced creation.
    this.showOnMapButton.setDisabled(
      !this.selectedCompanyId || this.selectedIsPlayer,
    );

    if (this.intelTier < 4) {
      const hint = getNextIntelUnlockDescription(this.intelTier) ?? "";
      this.intelBanner = this.add
        .text(
          absX,
          viewTop + viewHeight + 4,
          `🔒 Intel T${this.intelTier}/4 — ${hint}`,
          {
            fontSize: "14px",
            color: `#${theme.colors.textDim.toString(16).padStart(6, "0")}`,
          },
        )
        .setName("intelBanner");
      this.researchButton = new Button(this, {
        x: absX,
        y: viewTop + viewHeight + 24,
        autoWidth: true,
        label: "Research Intelligence →",
        testId: "rivals-research-intelligence",
        onClick: () => {
          (
            this.scene.get("GameHUDScene") as unknown as {
              switchContentScene: (n: string) => void;
            }
          ).switchContentScene("TechTreeScene");
        },
      });
    }
    // Hook tab switches → toggle ScrollFrame vs StandingsGraph.
    const originalSetActiveTab = this.tabGroup.setActiveTab.bind(this.tabGroup);
    this.tabGroup.setActiveTab = (index: number) => {
      originalSetActiveTab(index);
      if (index === 1) this.openStandingsTab();
      else this.openCompaniesTab();
    };

    // Apply layout positions/sizes and register for future resizes.
    this.relayout();
    attachReflowHandler(this, () => this.relayout());
  }

  private relayout(): void {
    const theme = getTheme();
    const L = getLayout();
    const contentTop = L.contentTop + GROUP_TAB_STRIP_HEIGHT;
    const contentHeight = L.contentHeight - GROUP_TAB_STRIP_HEIGHT;

    // PortraitPanel: setPosition triggers mask refresh, then setSize.
    // Keep the footer reserve so stat rows stay inside the panel.
    this.portrait.setPosition(L.sidebarLeft, contentTop);
    this.portrait.setSize(
      L.sidebarWidth,
      Math.max(0, contentHeight - CompetitionScene.PROFILE_FOOTER_RESERVE),
    );

    // Content panel.
    this.contentPanel.setPosition(L.mainContentLeft, contentTop);
    this.contentPanel.setSize(L.mainContentWidth, contentHeight);

    // Re-read content area after panel resize to get fresh inset coords.
    const content = this.contentPanel.getContentArea();
    const absX = L.mainContentLeft + content.x;
    const absY = contentTop + content.y;

    // Tab strip.
    this.tabGroup.setPosition(absX, absY);
    this.tabGroup.setSize(Math.min(360, content.width), this.tabGroup.height);

    const tabHeight = theme.button.height;
    const viewTop = absY + tabHeight + 8;
    const viewHeight = content.height - tabHeight - this.footerReserve();

    this.standingsArea = {
      x: absX,
      y: viewTop,
      w: content.width,
      h: viewHeight,
    };

    // ScrollFrame + DataTable.
    if (this.tableFrame) {
      this.tableFrame.setPosition(absX, viewTop);
      this.tableFrame.setSize(content.width, viewHeight);
    }
    this.table.setSize(content.width, viewHeight);

    // Intel banner / action buttons.
    const bannerY = viewTop + viewHeight + 4;
    this.intelBanner?.setPosition(absX, bannerY);
    this.researchButton?.setPosition(absX, bannerY + 20);
    // Show on Map: sidebar footer on wide layouts; stacked below the
    // Research button on compact layouts (no sidebar) so hit areas
    // never overlap.
    if (this.showOnMapButton) {
      const pos = this.showOnMapPosition(L, absX, bannerY);
      this.showOnMapButton.setPosition(pos.x, pos.y);
    }
    // setSize only reflows panel chrome, not stat rows — re-emit the
    // current profile so row capping follows the new panel height.
    if (this.lastSelectionId) {
      this.updatePortraitForCompany(this.lastSelectionId, this.lastCompanies);
    }

    // StandingsGraph: no setSize support. If visible during resize, destroy it
    // so openStandingsTab() rebuilds at the new size. Force back to Companies
    // tab so the user isn't left staring at an empty area.
    if (this.standingsGraph?.visible) {
      this.standingsGraph.destroy();
      this.standingsGraph = null;
      this.hasAnimatedStandings = false;
      this.tableFrame?.setVisible(true);
    }
  }

  /** Vertical space below the table for banner/buttons (compact stacks two). */
  private footerReserve(): number {
    const L = getLayout();
    if (L.isCompact) return this.intelTier < 4 ? 120 : 60;
    return this.intelTier < 4 ? 68 : 28;
  }

  private showOnMapPosition(
    L: ReturnType<typeof getLayout>,
    absX: number,
    bannerY: number,
  ): { x: number; y: number } {
    if (L.isCompact) {
      return { x: absX, y: bannerY + (this.intelTier < 4 ? 64 : 4) };
    }
    return {
      x: L.sidebarLeft + 12,
      y: L.contentTop + L.contentHeight - 52,
    };
  }

  private openCompaniesTab(): void {
    this.tableFrame?.setVisible(true);
    this.standingsGraph?.setVisible(false);
  }

  private openStandingsTab(): void {
    this.tableFrame?.setVisible(false);
    if (!this.standingsGraph && this.standingsArea) {
      const area = this.standingsArea;
      this.standingsGraph = new StandingsGraph(this, {
        x: area.x,
        y: area.y,
        width: area.w,
        height: area.h,
        onMetricChange: (metric: StandingsMetric) => {
          if (!this.standingsGraph) return;
          const data = buildStandingsData(gameStore.getState(), metric);
          this.standingsGraph.setStandingsData(data);
        },
      });
    }
    if (this.standingsGraph) {
      const data = buildStandingsData(gameStore.getState(), "cash");
      this.standingsGraph.setMetric("cash");
      this.standingsGraph.setStandingsData(data);
      this.standingsGraph.setVisible(true);
      if (!this.hasAnimatedStandings) {
        this.standingsGraph.playDrawIn();
        this.hasAnimatedStandings = true;
      }
    }
  }

  private updatePortraitForCompany(
    companyId: string,
    companies: AICompany[],
  ): void {
    this.lastSelectionId = companyId;
    this.lastCompanies = companies;
    if (companyId === "player") {
      const state = gameStore.getState();
      const rankings = rankCompanies(state);
      const player = rankings.find((r) => r.isPlayer);
      const prevRank = state.rankHistory?.at(-2);
      const delta =
        prevRank !== undefined && player
          ? formatRankDelta(prevRank, player.rank)
          : "—";
      this.selectedIsPlayer = true;
      this.selectedCompanyId = null;
      this.showOnMapButton?.setDisabled(true);
      this.portrait.updatePortrait("company", 0, state.companyName, [
        { label: "Rank", value: player ? `#${player.rank}` : "—" },
        { label: "Rank Δ", value: delta },
        { label: "Cash", value: formatCash(state.cash) },
        { label: "Routes", value: String(state.activeRoutes.length) },
      ]);
      return;
    }
    const company = companies.find((c) => c.id === companyId);
    if (!company) return;
    this.selectedCompanyId = company.id;
    this.selectedIsPlayer = false;
    this.showOnMapButton?.setDisabled(false);

    const state = gameStore.getState();
    const empire = state.galaxy.empires.find((e) => e.id === company.empireId);
    const view = buildRivalView(company, this.intelTier, 0, 0, state);

    const details: { label: string; value: string }[] = [
      { label: "Company", value: company.name },
      { label: "Empire", value: empire?.name ?? "Unknown" },
      { label: "Style", value: personalityLabel(company.personality) },
      // Full-width continuation row: the two-column value budget truncates
      // behaviour summaries in the 240px sidebar.
      { label: "", value: personalitySummary(company.personality) },
      {
        label: "Routes",
        value: String(view.routeCount ?? company.activeRoutes.length),
      },
    ];
    if (view.techBranch !== undefined) {
      details.push({ label: "Tech Branch", value: view.techBranch });
      details.push({ label: "Tech Tier", value: `T${view.techTier ?? 0}` });
    } else {
      details.push({ label: "Tech Branch", value: "🔒 T1" });
    }
    if (view.hubTier !== undefined) {
      details.push({ label: "Hub Tier", value: String(view.hubTier) });
      details.push({
        label: "Contracts",
        value: String(view.contractsCompleted ?? 0),
      });
    } else {
      details.push({ label: "Hub Tier", value: "🔒 T2" });
    }
    details.push({
      label: "Capacity Used",
      value:
        view.usedCapacity !== undefined ? String(view.usedCapacity) : "🔒 T3",
    });
    details.push({
      label: "Cash",
      value: view.cash !== undefined ? formatCash(view.cash) : "🔒 T4",
    });
    details.push({
      label: "Status",
      value: company.bankrupt ? "BANKRUPT" : "Active",
    });

    this.portrait.showCEO(company, details);
  }
}
