import * as Phaser from "phaser";
import { gameStore } from "../data/GameStore.ts";
import { isInDistanceBand, matchesScopeBand } from "./routesFinderFilters.ts";
import { canSwitchToActiveRoutesTab } from "./routesTabGuards.ts";
import type { DistanceBand, RouteScopeBand } from "./routesFinderFilters.ts";
import { CargoType } from "../data/types.ts";
import type { CargoType as CargoTypeValue } from "../data/types.ts";
import { fitEmpireName, interEmpireLabel } from "../ui/empireLabels.ts";
import {
  getTheme,
  measureText,
  colorToString,
  Button,
  DataTable,
  ScrollFrame,
  Dropdown,
  AutocompleteInput,
  MiniMap,
  Modal,
  ScrollableList,
  Panel,
  GlassPanel,
  TabGroup,
  PortraitPanel,
  openRouteBuilder,
  SceneUiDirector,
  createStarfield,
  getLayout,
  touchMinPx,
  getCargoIconKey,
  getCargoColor,
  getCargoLabel,
  getCargoShortLabel,
  attachReflowHandler,
} from "../ui/index.ts";
import {
  calculateDistance,
  calculateLicenseFee,
  createRoute,
  deleteRoute,
  estimateRouteRevenue,
  estimateRouteFuelCost,
  scanAllRouteOpportunities,
  addCargoLock,
  removeCargoLocks,
  setRoutePaused,
  getRouteScope,
  getAvailableRouteSlots,
  getUsedRouteSlots,
  getFreeRouteSlots,
  getAvailableLocalRouteSlots,
  getUsedLocalRouteSlots,
  getFreeLocalRouteSlots,
  getAvailableGalacticRouteSlots,
  getUsedGalacticRouteSlots,
  getFreeGalacticRouteSlots,
} from "../game/routes/RouteManager.ts";
import type { RouteOpportunity } from "../game/routes/RouteManager.ts";
import {
  findPath,
  countBorderCrossings,
} from "../game/routes/HyperlaneRouter.ts";
import {
  getTotalFreightCapacity,
  getTotalPassengerCapacity,
  getFreightHullMark,
  getPassengerHullMark,
} from "../game/tech/TechEffects.ts";
import { getCapacityCostForScope } from "../game/fleet/CapacityManager.ts";
import {
  validateRouteCreation,
  getEmpireForPlanet,
  checkTradePolicyViolation,
} from "../game/empire/EmpireAccessManager.ts";
import {
  findTagOfKind,
  removeTagsByKind,
} from "../game/diplomacy/StandingTags.ts";
import type { GalaxyMapScene } from "./GalaxyMapScene.ts";
import type { GameHUDScene } from "./GameHUDScene.ts";
import {
  getFinderLayoutMetrics,
  getFinderRangeLabel,
  planFinderColumns,
  COMPACT_LAYOUT_MAX_WIDTH,
} from "./routesFinderLayout.ts";
import type {
  FinderColumnPlan,
  FinderLayoutMetrics,
} from "./routesFinderLayout.ts";

function formatCash(n: number): string {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(Math.round(n));
  return sign + "\u00A7" + abs.toLocaleString("en-US");
}

function formatCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `§${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `§${(abs / 1_000).toFixed(0)}K`;
  if (abs >= 1_000) return `§${(abs / 1_000).toFixed(1)}K`;
  return `§${Math.round(abs)}`;
}

/** Signed forms reserved for profit/loss deltas: +>0, -<0, unsigned §0. */
function formatSignedCash(n: number): string {
  const r = Math.round(n);
  return (
    (r > 0 ? "+" : r < 0 ? "-" : "") + "§" + Math.abs(r).toLocaleString("en-US")
  );
}
function formatSignedCompact(n: number): string {
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${sign}§${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${sign}§${(abs / 1_000).toFixed(0)}K`;
  if (abs >= 1_000) return `${sign}§${(abs / 1_000).toFixed(1)}K`;
  return `${sign}§${Math.round(abs)}`;
}

function trendArrow(trend: "rising" | "stable" | "falling"): string {
  if (trend === "rising") return "\u25B2";
  if (trend === "falling") return "\u25BC";
  return "\u25C6";
}

/** Route-finder Empire column bounds (px). Min is a fallback for narrow panels. */
const EMPIRE_COL_MIN_W = 60;
/** Cell padding inside the Empire column. */
const EMPIRE_COL_SLACK = 16;

export class RoutesScene extends Phaser.Scene {
  // ── Active Routes tab state ──
  private selectedRouteId: string | null = null;
  private routeTable!: DataTable;
  private routeScrollFrame!: ScrollFrame;
  private portrait!: PortraitPanel;
  private ui!: SceneUiDirector;
  private selectedRouteSummary!: Phaser.GameObjects.Text;
  private selectedRouteHint!: Phaser.GameObjects.Text;
  private deleteRouteButton!: Button;
  private setCargoButton!: Button;
  private pauseRouteButton!: Button;
  private addRouteBtn!: Button;
  private customRouteBtn!: Button;
  private finderButtons: Button[] = [];
  private activeButtons: Button[] = [];
  private finderContent!: Phaser.GameObjects.Container;
  private contentInnerX = 12;
  private finderFilters: Phaser.GameObjects.Container[] = [];
  private freightCapacityText!: Phaser.GameObjects.Text;
  private passengerCapacityText!: Phaser.GameObjects.Text;
  private hullMarkText!: Phaser.GameObjects.Text;

  // ── Route Finder tab state ──
  private finderTable!: DataTable;
  private finderScrollFrame!: ScrollFrame;
  private finderSummary!: Phaser.GameObjects.Text;
  private finderRange!: Phaser.GameObjects.Text;
  private scrollTrack!: Phaser.GameObjects.Rectangle;
  private scrollThumb!: Phaser.GameObjects.Rectangle;
  private finderLayout!: FinderLayoutMetrics;
  private finderColumns!: FinderColumnPlan;
  private opportunities: RouteOpportunity[] = [];
  private finderCargoFilter: CargoTypeValue | null = null;
  private finderDistanceBand: DistanceBand = null;
  private finderScopeBand: RouteScopeBand = null;
  private finderEmpireFilter: string | null = null;
  /** Width of the finder table's Empire column (grows with the panel). */
  private finderEmpireColW = EMPIRE_COL_MIN_W;
  private empireFitCache = new Map<string, boolean>();
  /** Free-text system name filter. Empty string disables. Matched as a
   *  case-insensitive substring against both endpoint system names. */
  private finderSystemQuery = "";

  // ── Sidebar mini-map ──
  // MiniMap has no setSize() — it's destroyed and rebuilt in relayout().
  private miniMap!: MiniMap;
  private miniMapHeight = 150;
  private miniMapGap = 8;

  // ── Main layout panels ──
  private contentPanel!: GlassPanel;
  private tabGroup!: TabGroup;
  private createSelectedBtn!: Button;

  constructor() {
    super({ key: "RoutesScene" });
  }

  switchToActiveRoutesTab(): void {
    // The tutorial can call this while the scene is not running (not yet
    // created, or already shut down) — there is no tab strip to update then.
    if (!canSwitchToActiveRoutesTab(this.sys, Boolean(this.tabGroup))) return;
    this.tabGroup.setActiveTab(1);
    this.refreshActiveTable();
  }

  getCreateRouteBtnBounds(): { x: number; y: number; w: number; h: number } {
    const b = this.createSelectedBtn.getBounds();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }

  getFirstFinderRowBounds(): {
    x: number;
    y: number;
    w: number;
    h: number;
  } | null {
    return this.finderTable?.getFirstRowBounds() ?? null;
  }

  /** Test/tutorial helper: select the highlighted (first) finder row. */
  selectFirstFinderRow(): boolean {
    return this.finderTable?.selectRowByIndex(0) ?? false;
  }

  create(): void {
    this.selectedRouteId = null;
    this.ui = new SceneUiDirector(this);
    const L = getLayout();

    createStarfield(this);

    // Sidebar portrait — shortened to leave room for mini-map below
    const portraitHeight =
      L.contentHeight - this.miniMapHeight - this.miniMapGap;

    this.portrait = new PortraitPanel(this, {
      x: L.sidebarLeft,
      y: L.contentTop,
      width: L.sidebarWidth,
      height: portraitHeight,
    });

    // Mini-map sits below the portrait panel in the sidebar
    this.miniMap = new MiniMap({
      scene: this,
      x: L.sidebarLeft,
      y: L.contentTop + portraitHeight + this.miniMapGap,
      width: L.sidebarWidth,
      height: this.miniMapHeight,
      depth: 0,
    });
    this.portrait.updatePortrait(
      "planet",
      0,
      "Route Command",
      [
        { label: "", value: "Pick a route in the" },
        { label: "", value: "table to see cargo," },
        { label: "", value: "tariff and profit." },
      ],
      { planetType: "frontier" },
    );
    // ── Build tab content containers ──
    const finderContent = this.add.container(0, 0);
    const activeContent = this.add.container(0, 0);
    this.finderContent = finderContent;

    // ── Main Panel with TabGroup ──
    const panelX = L.mainContentLeft;
    const panelY = L.contentTop;
    const panelW = L.mainContentWidth;
    const panelH = L.contentHeight;

    // Background panel
    this.contentPanel = new GlassPanel(this, {
      x: panelX,
      y: panelY,
      width: panelW,
      height: panelH,
      title: "Route Command Center",
    });

    // Tab group sits at the top of the content area
    const tabY = panelY + this.contentPanel.getContentY();
    const tabContentY = 0; // relative to tab content container

    this.tabGroup = new TabGroup(this, {
      x: panelX,
      y: tabY,
      width: panelW,
      tabs: [
        { label: "\u2605 Route Finder", content: finderContent },
        { label: "\u2693 Active Routes", content: activeContent },
      ],
      defaultTab: 0,
      onTabChange: (index) => this.syncTabHitGating(index),
    });

    const contentInnerX = 12;
    const contentInnerW = panelW - 24;
    this.contentInnerX = contentInnerX;
    this.finderLayout = getFinderLayoutMetrics(
      panelH,
      contentInnerW,
      L.gameWidth >= COMPACT_LAYOUT_MAX_WIDTH ? L.gameHeight : 450,
      touchMinPx(),
    );
    this.finderColumns = planFinderColumns(
      contentInnerW,
      L.gameWidth < COMPACT_LAYOUT_MAX_WIDTH,
    );
    const summaryHeight = this.finderLayout.summaryHeight;
    const short = this.finderLayout.short;

    // Both tabs' table slots come from the shared pure layout helper so
    // create() and relayout() always agree.
    let tableTop = tabContentY + summaryHeight;
    let tableHeight = this.finderLayout.activeTableHeight;

    // ════════════════════════════════════════════════════════════════
    // TAB 0 — ROUTE FINDER
    // ════════════════════════════════════════════════════════════════

    const secondaryColor = colorToString(getTheme().color.text.secondary);
    this.finderSummary = this.add.text(
      contentInnerX,
      tabContentY + 6,
      short
        ? "Select a route · Enter to create"
        : "Scanning all possible routes... Select a route and press Enter to create it.",
      {
        fontSize: `${getTheme().fonts.caption.size}px`,
        fontFamily: getTheme().fonts.caption.family,
        color: secondaryColor,
        wordWrap: { width: contentInnerW - 270 },
      },
    );
    finderContent.add(this.finderSummary);

    // Row-range / scroll affordance. Kept in the summary band so it never
    // competes with table cell text, and hidden when every row fits.
    this.finderRange = this.add
      .text(contentInnerX + contentInnerW, tabContentY + 6, "", {
        fontSize: `${getTheme().fonts.caption.size}px`,
        fontFamily: getTheme().fonts.caption.family,
        color: colorToString(getTheme().color.accent.info),
      })
      .setOrigin(1, 0);
    finderContent.add(this.finderRange);

    // ── Filter dropdowns (cargo / distance / scope / empire) ──
    // Two compact rows of two dropdowns replace the previous four button rows,
    // recovering ~90 px of vertical space for the route table.
    const dropH = 28;
    const dw = this.finderLayout.dropdownWidths;
    const [cargoAt, distAt, scopeAt, empireAt, searchAt] =
      this.finderFilterSlots();
    // Phone menus stay inside the content band, clear of the HUD.
    const menuBounds = () => {
      const { contentTop, contentHeight } = getLayout();
      return { top: contentTop, bottom: contentTop + contentHeight };
    };

    // Row 1 — Cargo type
    const allCargoFilters: Array<{
      label: string;
      value: CargoTypeValue | null;
    }> = [
      { label: "Cargo: All", value: null },
      ...Object.values(CargoType).map((ct) => ({
        label: getCargoShortLabel(ct),
        value: ct as CargoTypeValue,
      })),
    ];
    const cargoDropdown = new Dropdown(this, {
      ...cargoAt,
      menuBounds,
      width: dw.cargo,
      height: dropH,
      fontSize: 11,
      options: allCargoFilters.map((f) => ({
        label: f.label,
        value: f.value ?? "",
      })),
      defaultIndex: 0,
      onChange: (value) => {
        this.finderCargoFilter =
          value === "" ? null : (value as CargoTypeValue);
        this.refreshFinderTable();
      },
    });
    finderContent.add(cargoDropdown);

    // Row 1 — Distance band
    const distanceBands: Array<{ label: string; value: DistanceBand }> = [
      { label: "Any Distance", value: null },
      { label: "Short (<50)", value: "short" },
      { label: "Med (50-150)", value: "medium" },
      { label: "Long (>150)", value: "long" },
    ];
    const distDropdown = new Dropdown(this, {
      ...distAt,
      menuBounds,
      width: dw.distance,
      height: dropH,
      fontSize: 11,
      options: distanceBands.map((b) => ({
        label: b.label,
        value: b.value ?? "",
      })),
      defaultIndex: 0,
      onChange: (value) => {
        this.finderDistanceBand = (value === "" ? null : value) as DistanceBand;
        this.refreshFinderTable();
      },
    });
    finderContent.add(distDropdown);

    // Row 2 — Scope band
    const scopeBands: Array<{ label: string; value: RouteScopeBand }> = [
      { label: "All Scopes", value: null },
      { label: "Intra System", value: "system" },
      { label: "Intra Empire", value: "empire" },
      { label: "Galactic", value: "galactic" },
    ];
    const scopeDropdown = new Dropdown(this, {
      ...scopeAt,
      menuBounds,
      width: dw.scope,
      height: dropH,
      fontSize: 11,
      options: scopeBands.map((s) => ({
        label: s.label,
        value: s.value ?? "",
      })),
      defaultIndex: 0,
      onChange: (value) => {
        this.finderScopeBand = (value === "" ? null : value) as RouteScopeBand;
        this.refreshFinderTable();
      },
    });
    finderContent.add(scopeDropdown);

    // Row 2 — Empire
    const initState = gameStore.getState();
    this.finderEmpireFilter = initState.playerEmpireId ?? null;
    const empires = initState.galaxy.empires ?? [];
    const empireOptions = [
      { label: "All Empires", value: "" },
      ...empires.map((e) => ({ label: e.name, value: e.id })),
    ];
    const defaultEmpireIdx = Math.max(
      0,
      empireOptions.findIndex(
        (o) => o.value === (initState.playerEmpireId ?? ""),
      ),
    );
    const empireDropdown = new Dropdown(this, {
      ...empireAt,
      menuBounds,
      width: dw.empire,
      height: dropH,
      fontSize: 11,
      options: empireOptions,
      defaultIndex: defaultEmpireIdx,
      onChange: (value) => {
        this.finderEmpireFilter = value === "" ? null : value;
        this.refreshFinderTable();
      },
    });
    finderContent.add(empireDropdown);

    // System name search — substring-matches either endpoint's star system
    // name and pairs nicely with the existing scope filter (e.g. "Helios"
    // + "Intra System" surfaces every local route inside that system).
    // The same suggestion list also offers click-to-jump for fast picking
    // when the player remembers a name but not its empire.
    const systemSearch = new AutocompleteInput(this, {
      ...searchAt,
      width: dw.search,
      height: dropH,
      placeholder: "System search…",
      getSuggestions: (query) => {
        const sys = gameStore.getState().galaxy.systems;
        // Build candidate list lazily so it picks up galaxy regeneration
        // on a new game without rebuilding the widget.
        void query; // filtering happens inside the widget
        return sys.map((s) => ({ id: s.id, label: s.name }));
      },
      onChange: (query) => {
        this.finderSystemQuery = query;
        this.refreshFinderTable();
      },
      onSelect: (item) => {
        // Selecting a suggestion locks the query to that exact name so
        // the table narrows to routes touching that one system.
        this.finderSystemQuery = item.label;
        this.refreshFinderTable();
      },
      onClear: () => {
        this.finderSystemQuery = "";
        this.refreshFinderTable();
      },
    });
    finderContent.add(systemSearch);
    this.finderFilters = [
      cargoDropdown,
      distDropdown,
      scopeDropdown,
      empireDropdown,
      systemSearch,
    ];

    const finderTableTop = this.finderLayout.finderTableTop;
    const finderTableHeight = this.finderLayout.finderTableHeight;

    // Active-routes tab has a fixed header area (summary + hint texts only).
    const activeTableTop = tabContentY + this.finderLayout.activeTableTop;
    const activeTableHeight = this.finderLayout.activeTableHeight;

    // Feed the shared variables still referenced by routeTable / buttons below.
    tableTop = activeTableTop;
    tableHeight = activeTableHeight;

    this.finderScrollFrame = new ScrollFrame(this, {
      x: contentInnerX,
      y: finderTableTop,
      width: contentInnerW,
      height: finderTableHeight,
    });
    finderContent.add(this.finderScrollFrame);

    // The system-search dropdown opens downward over the route table area.
    // Phaser containers paint children in sibling order — bringing the
    // search widget to the top of `finderContent` after the table is added
    // keeps its suggestion list above the table cells.
    finderContent.bringToTop(systemSearch);

    // The Empire column takes whatever width the other columns leave over
    // (up to a full 24-character name) so names are shown whole, not sliced.
    const cw = this.finderColumns.widths;
    this.finderEmpireColW = cw.empire ?? EMPIRE_COL_MIN_W;
    const fitCell = (value: unknown, width: number): string => {
      const text = String(value ?? "");
      const font = getTheme().fonts.body;
      const maxChars = Math.max(
        1,
        Math.floor((width - 16) / (font.size * 0.62)),
      );
      return text.length <= maxChars
        ? text
        : `${text.slice(0, Math.max(1, maxChars - 1))}\u2026`;
    };
    const plan = this.finderColumns;
    this.finderTable = new DataTable(this, {
      x: 0,
      y: 0,
      width: contentInnerW,
      height: finderTableHeight,
      contentSized: true,
      rowAlphaFn: (row) => (row["_unavailableReason"] ? 0.4 : 0.95),
      rowTooltipFn: (row) =>
        (row["_unavailableReason"] as string | undefined) ?? null,
      columns: [
        {
          key: "origin",
          label: "From",
          width: cw.origin,
          sortable: true,
          format: (v) => fitCell(v, cw.origin),
        },
        {
          key: "destination",
          label: "To",
          width: cw.destination,
          sortable: true,
          format: (v) => fitCell(v, cw.destination),
        },
        ...(plan.showEmpire
          ? [
              {
                key: "empire",
                label: "Empire",
                width: cw.empire,
                sortable: true,
              },
            ]
          : []),
        {
          key: "cargo",
          label: "Cargo",
          width: cw.cargo,
          sortable: true,
          format: (v) => getCargoShortLabel(v as string),
          iconFn: (v) => getCargoIconKey(v as string),
          iconTintFn: (v) => getCargoColor(v as string),
        },
        {
          key: "restricted",
          label: "",
          width: cw.restricted,
          align: "center",
          colorFn: () => getTheme().colors.loss,
        },
        ...(plan.showTariff
          ? [
              {
                key: "tariff",
                label: "Tariff",
                width: cw.tariff,
                align: "right" as const,
                sortable: true,
                format: (v: unknown) =>
                  typeof v === "number" ? `${Math.round(v * 100)}%` : "\u2014",
                colorFn: (v: unknown) => {
                  if (typeof v !== "number") return getTheme().color.text.muted;
                  if (v >= 0.15) return getTheme().colors.loss;
                  return getTheme().color.text.secondary;
                },
              },
            ]
          : []),
        ...(plan.showPrice
          ? [
              {
                key: "price",
                label: "Price",
                width: cw.price,
                align: "right" as const,
                sortable: true,
                format: (v: unknown) => `§${(v as number).toFixed(0)}`,
              },
            ]
          : []),
        {
          key: "trend",
          label: "",
          width: cw.trend,
          align: "center",
          colorFn: (v) => {
            const t = getTheme();
            if (v === "\u25B2") return t.colors.profit;
            if (v === "\u25BC") return t.colors.loss;
            return t.color.text.muted;
          },
        },
        ...(plan.showDist
          ? [
              {
                key: "dist",
                label: "Dist",
                width: cw.dist,
                align: "right" as const,
                sortable: true,
              },
            ]
          : []),
        {
          key: "profit",
          label: "Profit/turn",
          width: cw.profit,
          align: "right",
          sortable: true,
          format: (v) => formatSignedCompact(v as number),
          colorFn: (v) => {
            const t = getTheme();
            return (v as number) >= 0 ? t.colors.profit : t.colors.loss;
          },
        },
      ],
      keyboardNavigation: true,
      autoFocus: true,
      emptyStateText: "No route opportunities found",
      emptyStateHint: "Generate a galaxy first.",
      onRowSelect: (_rowIndex, rowData) => {
        const oppIdx = rowData["_index"] as number;
        this.updateFinderPortraitByIndex(oppIdx);
      },
      onRowActivate: (_rowIndex, rowData) => {
        const oppIdx = rowData["_index"] as number;
        this.createRouteFromOpportunityIndex(oppIdx);
      },
    });
    this.finderScrollFrame.setContent(this.finderTable);

    // Visible scrollbar for the content-sized table: ScrollFrame owns the
    // clipping/scrolling but draws no chrome, so draw a track + thumb here.
    const trackW = 6;
    this.scrollTrack = this.add
      .rectangle(
        contentInnerX + contentInnerW - trackW,
        finderTableTop,
        trackW,
        finderTableHeight,
        getTheme().colors.scrollbarTrack,
        0.55,
      )
      .setOrigin(0, 0)
      .setVisible(false);
    this.scrollThumb = this.add
      .rectangle(
        contentInnerX + contentInnerW - trackW,
        finderTableTop,
        trackW,
        36,
        getTheme().color.accent.primary,
        0.95,
      )
      .setOrigin(0, 0)
      .setVisible(false);
    finderContent.add([this.scrollTrack, this.scrollThumb]);
    // ScrollFrame already owns the wheel and scrollIntoView plumbing — it is
    // the single source of truth for the scroll offset. The scene only mirrors
    // its offset into the range label + custom thumb, never writes it back.
    // (A scene-local scrollTop would drift from the real contentLayer offset
    // and desync the "Showing 1–N of M" readout — see PR #371 review.)
    this.finderScrollFrame.on(
      "scrolled",
      (_scrollY: number, _maxScroll: number) => {
        this.syncFinderScrollChrome();
      },
    );

    // Finder action buttons (laid out via layoutFinderActionRow so they wrap
    // if the panel ever shrinks below the combined button width)
    this.createSelectedBtn = new Button(this, {
      x: 0,
      y: 0,
      autoWidth: true,
      label: "Create Route [Enter]",
      onClick: () => {
        const rowData = this.finderTable.getSelectedRow();
        if (rowData) {
          const oppIdx = rowData["_index"] as number;
          if (oppIdx >= 0 && oppIdx < this.opportunities.length) {
            this.createRouteFromOpportunityIndex(oppIdx);
          }
        }
      },
    });
    this.customRouteBtn = new Button(this, {
      x: 0,
      y: 0,
      autoWidth: true,
      label: "Custom Route...",
      onClick: () => this.startCreateRoute(),
    });
    this.finderButtons = [this.createSelectedBtn, this.customRouteBtn];
    this.layoutFinderActionRow(finderTableTop + finderTableHeight);
    // Primary CTA gets the accent fill/label treatment; Custom Route stays
    // secondary so the hierarchy reads at a glance (and at phone scale).
    this.createSelectedBtn.setActive(true);

    // ════════════════════════════════════════════════════════════════
    // TAB 1 — ACTIVE ROUTES
    // ════════════════════════════════════════════════════════════════

    this.selectedRouteSummary = this.add.text(
      contentInnerX,
      tabContentY + 4,
      "Pick a route to manage it",
      {
        fontSize: `${getTheme().fonts.value.size}px`,
        fontFamily: getTheme().fonts.value.family,
        color: colorToString(getTheme().colors.accent),
        wordWrap: { width: contentInnerW },
      },
    );
    activeContent.add(this.selectedRouteSummary);

    this.selectedRouteHint = this.add.text(
      contentInnerX,
      tabContentY + 24,
      "Enter on a route opens next useful step. Routes need a ship before profit estimates appear.",
      {
        fontSize: `${getTheme().fonts.caption.size}px`,
        fontFamily: getTheme().fonts.caption.family,
        color: colorToString(getTheme().colors.textDim),
        wordWrap: { width: contentInnerW },
      },
    );
    activeContent.add(this.selectedRouteHint);

    this.routeScrollFrame = new ScrollFrame(this, {
      x: contentInnerX,
      y: tableTop,
      width: contentInnerW,
      height: tableHeight,
    });
    activeContent.add(this.routeScrollFrame);
    this.routeTable = new DataTable(this, {
      x: 0,
      y: 0,
      width: contentInnerW,
      height: tableHeight,
      contentSized: true,
      columns: [
        // origin flexes to absorb extra width on wide displays.
        { key: "origin", label: "Origin", width: 110, flex: 1, sortable: true },
        {
          key: "destination",
          label: "Destination",
          width: 110,
          sortable: true,
        },
        {
          key: "distance",
          label: "Dist",
          width: 60,
          align: "right",
          sortable: true,
          format: (v) => (v as number).toFixed(1),
        },
        {
          key: "cargoType",
          label: "Cargo",
          width: 90,
          sortable: true,
          format: (v) => getCargoShortLabel(v as string),
          iconFn: (v) => {
            const val = v as string;
            return val && val !== "None" ? getCargoIconKey(val) : null;
          },
          iconTintFn: (v) => {
            const val = v as string;
            return val && val !== "None" ? getCargoColor(val) : null;
          },
        },
        {
          key: "revenue",
          label: "Revenue",
          width: 90,
          align: "right",
          format: (v) =>
            (v as string | number) === "\u2014"
              ? "\u2014"
              : formatCash(v as number),
          colorFn: (v) => {
            const t = getTheme();
            return typeof v === "number" ? t.colors.profit : t.colors.textDim;
          },
        },
        {
          key: "fuelCost",
          label: "Fuel",
          width: 80,
          align: "right",
          format: (v) =>
            (v as string | number) === "\u2014"
              ? "\u2014"
              : formatCash(v as number),
          colorFn: (v) => {
            const t = getTheme();
            return typeof v === "number" ? t.colors.loss : t.colors.textDim;
          },
        },
        {
          key: "profit",
          label: "Profit",
          width: 90,
          align: "right",
          sortable: true,
          format: (v) =>
            (v as string | number) === "\u2014"
              ? "\u2014"
              : formatSignedCash(v as number),
          colorFn: (v) => {
            const t = getTheme();
            if (typeof v !== "number") return t.colors.textDim;
            return v >= 0 ? t.colors.profit : t.colors.loss;
          },
        },
      ],
      keyboardNavigation: false,
      emptyStateText: "No trade routes yet",
      emptyStateHint: "Use Route Finder to discover profitable routes.",
      onRowActivate: () => {
        this.activateSelectedRoute();
      },
      onRowSelect: (_rowIndex, rowData) => {
        this.selectedRouteId = rowData["id"] as string;
        this.updateSelectedRouteUi();
        const galaxyScene = this.scene.get(
          "GalaxyMapScene",
        ) as GalaxyMapScene | null;
        galaxyScene?.focusRoute?.(this.selectedRouteId);
      },
    });
    this.routeScrollFrame.setContent(this.routeTable);

    // Active routes buttons
    const activeButtonY = tableTop + tableHeight + 8;

    this.deleteRouteButton = new Button(this, {
      x: contentInnerX,
      y: activeButtonY,
      width: 120,
      label: "Delete Route",
      disabled: true,
      onClick: () => this.confirmDeleteRoute(),
    });
    activeContent.add(this.deleteRouteButton);

    this.setCargoButton = new Button(this, {
      x: contentInnerX + 140,
      y: activeButtonY,
      width: 120,
      label: "Set Cargo",
      disabled: true,
      onClick: () => this.showSetCargo(),
    });
    activeContent.add(this.setCargoButton);

    this.pauseRouteButton = new Button(this, {
      x: contentInnerX + 280,
      y: activeButtonY,
      width: 120,
      label: "Pause",
      disabled: true,
      onClick: () => this.toggleRoutePause(),
    });
    activeContent.add(this.pauseRouteButton);

    this.addRouteBtn = new Button(this, {
      x: contentInnerX + 420,
      y: activeButtonY,
      width: 140,
      label: "Create Route",
      onClick: () => this.startCreateRoute(),
    });
    activeContent.add(this.addRouteBtn);
    this.activeButtons = [
      this.deleteRouteButton,
      this.setCargoButton,
      this.pauseRouteButton,
      this.addRouteBtn,
    ];

    // Capacity status readout pinned to the right of the Active Routes
    // header. Color reflects utilization band (green/yellow/orange/red).
    const capacityRightX = contentInnerX + contentInnerW;
    this.freightCapacityText = this.add
      .text(capacityRightX, tabContentY + 2, "FC 0/0", {
        fontSize: `${getTheme().fonts.value.size}px`,
        fontFamily: getTheme().fonts.value.family,
        color: colorToString(getTheme().colors.text),
      })
      .setOrigin(1, 0);
    activeContent.add(this.freightCapacityText);

    this.passengerCapacityText = this.add
      .text(capacityRightX, tabContentY + 22, "PC 0/0", {
        fontSize: `${getTheme().fonts.value.size}px`,
        fontFamily: getTheme().fonts.value.family,
        color: colorToString(getTheme().colors.text),
      })
      .setOrigin(1, 0);
    activeContent.add(this.passengerCapacityText);

    // Hull-mark badge for the route creation context (active tab header).
    this.hullMarkText = this.add
      .text(capacityRightX, tabContentY + 42, "Hulls: Mk1 / Mk1", {
        fontSize: `${getTheme().fonts.caption.size}px`,
        fontFamily: getTheme().fonts.caption.family,
        color: colorToString(getTheme().colors.textDim),
      })
      .setOrigin(1, 0);
    activeContent.add(this.hullMarkText);

    // ── Initial data load ──
    this.refreshFinderTable();
    this.refreshActiveTable();
    this.updateSelectedRouteUi();

    // Apply layout positions/sizes and register for future resizes.
    this.relayout();
    attachReflowHandler(this, () => this.relayout());
  }

  /**
   * Phaser still routes pointer input to objects inside a hidden container.
   * TabGroup hides only the inactive tab's container, so gate each tab's
   * buttons' hit zones on the active tab or the hidden tab's "Create Route"
   * would sit on top of the finder's action row and steal taps.
   */
  private syncTabHitGating(activeIndex: number): void {
    if (!this.finderButtons || !this.activeButtons) return;
    for (const btn of this.finderButtons) btn.setHitEnabled(activeIndex === 0);
    for (const btn of this.activeButtons) btn.setHitEnabled(activeIndex === 1);
  }

  /** Positions of the four filters and the search box, in that order. */
  private finderFilterSlots(): Array<{ x: number; y: number }> {
    const { short, summaryHeight, dropdownWidths: dw } = this.finderLayout;
    const gap = 8;
    const left = this.contentInnerX;
    const row1 = summaryHeight - 4;
    // One row on phone-landscape canvases; two rows on desktop.
    const row2 = short ? row1 : row1 + 28 + 4;
    const distX = left + dw.cargo + gap;
    const scopeX = short ? distX + dw.distance + gap : left;
    const empireX = scopeX + dw.scope + gap;
    return [
      { x: left, y: row1 },
      { x: distX, y: row1 },
      { x: scopeX, y: row2 },
      { x: empireX, y: row2 },
      { x: empireX + dw.empire + gap, y: row2 },
    ];
  }

  private layoutFinderFilters(): void {
    const dw = this.finderLayout.dropdownWidths;
    const widths = [dw.cargo, dw.distance, dw.scope, dw.empire, dw.search];
    this.finderFilterSlots().forEach(({ x, y }, i) => {
      const filter = this.finderFilters[i];
      filter.setPosition(x, y);
      if (filter instanceof Dropdown) filter.setSize(widths[i], 28);
    });
  }

  private relayout(): void {
    const L = getLayout();
    const portraitHeight =
      L.contentHeight - this.miniMapHeight - this.miniMapGap;

    // PortraitPanel: setPosition before setSize.
    this.portrait.setPosition(L.sidebarLeft, L.contentTop);
    this.portrait.setSize(L.sidebarWidth, portraitHeight);

    // MiniMap has no setSize() — destroy and rebuild at new position/size.
    this.miniMap.destroy();
    this.miniMap = new MiniMap({
      scene: this,
      x: L.sidebarLeft,
      y: L.contentTop + portraitHeight + this.miniMapGap,
      width: L.sidebarWidth,
      height: this.miniMapHeight,
      depth: 0,
    });
    // Redraw empty state after rebuild; the next route selection will repopulate.
    this.miniMap.drawEmpty();

    // Content (background) panel.
    this.contentPanel.setPosition(L.mainContentLeft, L.contentTop);
    this.contentPanel.setSize(L.mainContentWidth, L.contentHeight);

    // Tab group.
    const tabY = L.contentTop + this.contentPanel.getContentY();
    this.tabGroup.setPosition(L.mainContentLeft, tabY);
    this.tabGroup.setSize(L.mainContentWidth, this.tabGroup.height);

    // Table geometry comes from the same pure helper used in create().
    const innerW = L.mainContentWidth - 24;
    this.finderLayout = getFinderLayoutMetrics(
      L.contentHeight,
      innerW,
      L.gameWidth >= COMPACT_LAYOUT_MAX_WIDTH ? L.gameHeight : 450,
      touchMinPx(),
    );
    const { finderTableTop, finderTableHeight } = this.finderLayout;
    const { activeTableTop, activeTableHeight } = this.finderLayout;

    this.layoutFinderFilters();

    // Finder ScrollFrame + DataTable.
    this.finderScrollFrame.setPosition(12, finderTableTop);
    this.finderScrollFrame.setSize(innerW, finderTableHeight);
    this.finderTable.setSize(innerW, finderTableHeight);
    this.finderRange.setPosition(12 + innerW, 6);
    this.scrollTrack
      .setPosition(12 + innerW - 6, finderTableTop)
      .setSize(6, finderTableHeight);
    // ScrollFrame setSize() clamps its own offset; just re-sync the chrome.
    this.syncFinderScrollChrome();

    // Active Routes ScrollFrame + DataTable.
    this.routeScrollFrame.setPosition(12, activeTableTop);
    this.routeScrollFrame.setSize(L.mainContentWidth - 24, activeTableHeight);
    this.routeTable.setSize(L.mainContentWidth - 24, activeTableHeight);

    // Hit zones change size when the FIT scale changes (phone <-> desktop), so
    // re-run the hit-aware button rows after the layout switch.
    if (this.finderButtons?.length) {
      this.layoutFinderActionRow(finderTableTop + finderTableHeight);
    }
    this.layoutActiveButtons(activeTableTop + activeTableHeight);
    this.syncTabHitGating(this.tabGroup.getActiveIndex());
  }

  /**
   * Place the finder's action buttons just below the table frame. The row is
   * offset by the button's hit-zone overhang so the padded tap zone (taller
   * than the art on a phone) starts *below* the frame's bottom edge instead
   * of intersecting the last visible row.
   */
  private layoutFinderActionRow(tableBottom: number): void {
    const anyBtn = this.finderButtons[0];
    if (!anyBtn) return;
    const overhang = Math.max(0, (anyBtn.hitHeight - anyBtn.height) / 2);
    const y = tableBottom + 8 + overhang;
    this.flowButtonRow(
      this.finderContent,
      this.contentInnerX,
      y,
      this.contentInnerX + getLayout().mainContentWidth - 24,
      this.finderButtons,
      12,
      6,
    );
  }

  /** Lay the Active Routes action row out by hit width so zones don't touch. */
  private layoutActiveButtons(tableBottom: number): void {
    if (!this.activeButtons?.length) return;
    const first = this.activeButtons[0];
    const overhang = Math.max(0, (first.hitHeight - first.height) / 2);
    const y = tableBottom + 8 + overhang;
    let x = this.contentInnerX;
    for (const btn of this.activeButtons) {
      const padLeft = (btn.hitWidth - btn.width) / 2;
      btn.setPosition(x + padLeft, y);
      x += Math.max(btn.hitWidth, btn.width) + 12;
    }
  }

  // ════════════════════════════════════════════════════════════════
  // ROUTE FINDER methods
  // ════════════════════════════════════════════════════════════════

  private refreshFinderTable(): void {
    const state = gameStore.getState();
    this.opportunities = scanAllRouteOpportunities(
      state.galaxy.planets,
      state.galaxy.systems,
      state.market,
      state.activeRoutes,
      state.cash,
      state,
    );

    // Pre-build planet → systemId / empireId lookup maps once per refresh.
    // Without these, the row mapper below calls getEmpireForPlanet 4× per row
    // (each doing a linear find over systems and planets), and the new scope
    // filter would do the same lookups again.
    const planetSystemMap = new Map<string, string>();
    const planetEmpireMap = new Map<string, string | null>();
    for (const planet of state.galaxy.planets) {
      planetSystemMap.set(planet.id, planet.systemId);
      planetEmpireMap.set(
        planet.id,
        getEmpireForPlanet(
          planet.id,
          state.galaxy.systems,
          state.galaxy.planets,
        ),
      );
    }

    // Pre-compute free slots for unavailability checks
    const freeSystemSlots = getFreeLocalRouteSlots(state);
    const freeEmpireSlots = getFreeRouteSlots(state);
    const freeGalacticSlots = getFreeGalacticRouteSlots(state);

    // system-id → lowercase name, for substring matching against the
    // search-box query. Building it here (rather than each predicate
    // call) keeps the filter O(N) instead of O(N × systemCount).
    const systemNameLower = new Map<string, string>();
    for (const s of state.galaxy.systems) {
      systemNameLower.set(s.id, s.name.toLowerCase());
    }
    const systemQueryLower = this.finderSystemQuery.trim().toLowerCase();

    // Apply cargo type + distance band + scope + empire + system filters
    const filtered = this.opportunities.filter((o) => {
      if (this.finderCargoFilter && o.bestCargoType !== this.finderCargoFilter)
        return false;
      if (!isInDistanceBand(o.distance, this.finderDistanceBand)) return false;
      const oSys = planetSystemMap.get(o.originPlanetId) ?? "";
      const dSys = planetSystemMap.get(o.destinationPlanetId) ?? "";
      const oEmp = planetEmpireMap.get(o.originPlanetId) ?? null;
      const dEmp = planetEmpireMap.get(o.destinationPlanetId) ?? null;
      if (!matchesScopeBand(oSys, dSys, oEmp, dEmp, this.finderScopeBand))
        return false;
      // OR logic is intentional: show routes that touch the selected empire
      // (either as origin OR destination) so players see all trade activity
      // involving their empire, not just intra-empire routes.
      if (
        this.finderEmpireFilter !== null &&
        oEmp !== this.finderEmpireFilter &&
        dEmp !== this.finderEmpireFilter
      )
        return false;
      if (systemQueryLower !== "") {
        const oName = systemNameLower.get(oSys) ?? "";
        const dName = systemNameLower.get(dSys) ?? "";
        if (
          !oName.includes(systemQueryLower) &&
          !dName.includes(systemQueryLower)
        ) {
          return false;
        }
      }
      return true;
    });

    // Ships no longer tracked individually; report 0 idle ships.
    const availableShips = 0;
    const profitableCount = filtered.filter(
      (o) => o.estProfit > 0 && !o.alreadyActive,
    ).length;
    const filterLabel = this.finderCargoFilter
      ? getCargoLabel(this.finderCargoFilter)
      : "all cargo";
    const sysUsed = getUsedLocalRouteSlots(state);
    const sysTot = getAvailableLocalRouteSlots(state);
    const empUsed = getUsedRouteSlots(state);
    const empTot = getAvailableRouteSlots(state);
    const galUsed = getUsedGalacticRouteSlots(state);
    const galTot = getAvailableGalacticRouteSlots(state);
    this.finderSummary.setColor(colorToString(getTheme().color.text.secondary));
    if (this.finderLayout.short) {
      this.finderSummary.setText(
        `${profitableCount} ${filterLabel} routes found · Enter to create`,
      );
    } else {
      this.finderSummary.setText(
        `${profitableCount} ${filterLabel} · Sys ${sysUsed}/${sysTot} · Emp ${empUsed}/${empTot} · Gal ${galUsed}/${galTot} · ${availableShips} idle · §${state.cash.toLocaleString("en-US")} · Enter`,
      );
    }

    // When the user has narrowed the set with any filter, raise the cap so
    // the long tail of (e.g.) interstellar routes actually surfaces. The
    // default 50 is plenty when sorted purely by profit DESC across all
    // routes; once filtered, 50 can hide most of what they asked for.
    const hasActiveFilter =
      this.finderCargoFilter !== null ||
      this.finderDistanceBand !== null ||
      this.finderScopeBand !== null ||
      this.finderSystemQuery.trim() !== "" ||
      this.finderEmpireFilter !== null;
    const displayLimit = hasActiveFilter ? 200 : 50;
    const displayed = filtered.slice(0, displayLimit);

    const rows = displayed.map((opp) => {
      // Map back to the original opportunities index for portrait/create
      const origIdx = this.opportunities.indexOf(opp);

      // Determine route scope for slot checking
      const oSysId = planetSystemMap.get(opp.originPlanetId) ?? "";
      const dSysId = planetSystemMap.get(opp.destinationPlanetId) ?? "";
      const oEmpId = planetEmpireMap.get(opp.originPlanetId) ?? null;
      const dEmpId = planetEmpireMap.get(opp.destinationPlanetId) ?? null;
      const isSystemRoute = oSysId === dSysId;
      const isGalacticRoute =
        !isSystemRoute &&
        oEmpId !== null &&
        dEmpId !== null &&
        oEmpId !== dEmpId;

      let unavailableReason: string | undefined;
      if (opp.alreadyActive) {
        unavailableReason = "Route already active";
      } else if (isSystemRoute && freeSystemSlots <= 0) {
        unavailableReason = "No system route slots available";
      } else if (isGalacticRoute && freeGalacticSlots <= 0) {
        unavailableReason = "No galactic route slots available";
      } else if (!isSystemRoute && !isGalacticRoute && freeEmpireSlots <= 0) {
        unavailableReason = "No empire route slots available";
      }

      // Empire & tariff info (use prebuilt map to avoid linear scans)
      const originEmpireId = oEmpId;
      const destEmpireId = dEmpId;
      const originEmpire = (state.galaxy.empires ?? []).find(
        (e) => e.id === originEmpireId,
      );
      const destEmpire = (state.galaxy.empires ?? []).find(
        (e) => e.id === destEmpireId,
      );
      const isInterEmpire =
        originEmpire && destEmpire && originEmpire.id !== destEmpire.id;
      const bodyFont = getTheme().fonts.body;
      const empireFits = (text: string) => {
        const key = `${text}|${this.finderEmpireColW}`;
        let fits = this.empireFitCache.get(key);
        if (fits === undefined) {
          fits =
            measureText(this, text, bodyFont.family, bodyFont.size).width <=
            this.finderEmpireColW - EMPIRE_COL_SLACK;
          this.empireFitCache.set(key, fits);
        }
        return fits;
      };
      const empireLabel = isInterEmpire
        ? interEmpireLabel(originEmpire.name, destEmpire.name)
        : originEmpire
          ? fitEmpireName(originEmpire.name, empireFits)
          : "\u2014";
      const empireColor = isInterEmpire
        ? destEmpire.color
        : originEmpire
          ? originEmpire.color
          : undefined;

      // Tariff rate for inter-empire routes
      const tariff = isInterEmpire ? destEmpire.tariffRate : undefined;
      // Tariff surcharge from trade policy
      const destPolicy = destEmpireId
        ? (state.empireTradePolicies ?? ({} as Record<string, never>))[
            destEmpireId
          ]
        : undefined;
      const tariffTotal =
        typeof tariff === "number" && destPolicy?.tariffSurcharge
          ? tariff + destPolicy.tariffSurcharge
          : tariff;

      // Check import/export ban restrictions
      let restricted: string | undefined;
      if (originEmpireId && destEmpireId) {
        const policyViolation = checkTradePolicyViolation(
          originEmpireId,
          destEmpireId,
          opp.bestCargoType,
          state.empireTradePolicies ?? {},
        );
        restricted = policyViolation ? "\u26D4" : undefined;
      }

      return {
        _index: origIdx,
        _unavailableReason: unavailableReason,
        origin: opp.originName,
        destination: opp.destinationName,
        empire: empireLabel,
        empireColor,
        cargo: opp.bestCargoType,
        restricted,
        tariff: tariffTotal,
        price: opp.destPrice,
        trend: trendArrow(opp.destTrend),
        dist: opp.distance.toFixed(1),
        profit: opp.estProfit,
        shipClass: opp.shipClass,
        ship: opp.alreadyActive
          ? `\u2713 ${opp.shipName}`
          : opp.shipSource === "autoBuy"
            ? `Buy ${opp.shipName}`
            : opp.shipName,
      };
    });

    // Context-aware empty-state hint. The default ("Generate a galaxy first")
    // is misleading once a galaxy exists — the real reason for an empty
    // table is almost always a too-narrow filter or no compatible ship.
    if (rows.length === 0) {
      const noGalaxy = state.galaxy.planets.length === 0;
      const hasFilter = hasActiveFilter;
      let emptyText = "No route opportunities found";
      let emptyHint: string;
      if (noGalaxy) {
        emptyHint = "Generate a galaxy first.";
      } else if (hasFilter) {
        const scopeLabel =
          this.finderScopeBand === "system"
            ? "system"
            : this.finderScopeBand === "empire"
              ? "empire"
              : this.finderScopeBand === "galactic"
                ? "galactic"
                : "";
        const subject = scopeLabel
          ? `${scopeLabel} ${filterLabel}`.trim()
          : filterLabel;
        emptyText = `No ${subject} routes match your filter`;
        emptyHint =
          "Widen the cargo, distance, or scope filter — or try Any/All.";
      } else {
        emptyHint = "Tech and luxury cargo unlocks more options later.";
      }
      this.finderTable.setEmptyState(emptyText, emptyHint);
    }

    this.finderTable.setRows(rows);
    // Reset the viewport to the top on a fresh data load. setScrollY emits the
    // `scrolled` event, which re-syncs the range label + thumb to row 1.
    this.finderScrollFrame.setScrollY(0);
    this.syncFinderScrollChrome();

    // DataTable's autoFocus emits onRowSelect for the first row, but an empty
    // result set emits nothing and would leave a stale route in the sidebar.
    if (rows.length === 0) {
      this.portrait.updatePortrait(
        "planet",
        0,
        "Route Command",
        [
          { label: "", value: "Pick a route in the" },
          { label: "", value: "table to see cargo," },
          { label: "", value: "tariff and profit." },
        ],
        { planetType: "frontier" },
      );
    }
  }

  /** Keep the range readout and the custom scrollbar in sync with the table. */
  private syncFinderScrollChrome(): void {
    if (!this.scrollTrack || !this.finderScrollFrame) return;
    const maxScroll = this.finderScrollFrame.getMaxScroll();
    const height = this.finderLayout?.finderTableHeight ?? 0;
    const scrollY = this.finderScrollFrame.getScrollY();

    // Derive the visible 1-based row range from the real rendered row
    // geometry (not a fixed 32px row model) so the range readout always
    // matches the rows actually inside the viewport.
    const headerH = this.finderTable?.contentHeaderHeight ?? 36;
    const viewportBodyH = Math.max(0, height - headerH);
    const range = this.finderTable?.getVisibleRowRange(scrollY, viewportBodyH);
    const total = this.finderTable?.renderedRowCount ?? 0;
    const label = range
      ? getFinderRangeLabel(range.first, range.last, total)
      : null;
    this.finderRange?.setText(label ?? "");

    const scrollable = maxScroll > 0;
    this.scrollTrack.setVisible(scrollable);
    this.scrollThumb.setVisible(scrollable);
    if (!scrollable) return;
    const thumbH = Math.max(24, (height / (height + maxScroll)) * height);
    const y =
      this.finderLayout.finderTableTop +
      (scrollY / maxScroll) * (height - thumbH);
    this.scrollThumb.setY(y);
    this.scrollThumb.setSize(6, thumbH);
  }

  /**
   * Lay buttons out in a horizontally-flowing row using their *hit* footprint
   * (art + padded tap zone) rather than their art width. On a phone the padded
   * zones are 44 CSS px even for small buttons, so spacing by art width makes
   * neighbouring actions' tap targets intersect — a tap between "Create Route"
   * and "Custom Route..." would land on whichever is drawn last.
   */
  private flowButtonRow(
    container: Phaser.GameObjects.Container,
    startX: number,
    startY: number,
    maxX: number,
    buttons: Button[],
    gap = 4,
    rowGap = 4,
  ): number {
    let x = startX;
    let y = startY;
    let rowHeight = 0;
    for (const btn of buttons) {
      const padLeft = (btn.hitWidth - btn.width) / 2;
      if (x !== startX && x + btn.hitWidth > maxX) {
        // wrap
        y += rowHeight + rowGap;
        x = startX;
        rowHeight = 0;
      }
      btn.setPosition(x + padLeft, y);
      container.add(btn);
      // Advance by the full padded zone (plus the gap) so the next button's
      // zone starts clear of this one.
      x += Math.max(btn.hitWidth, btn.width) + gap;
      if (btn.hitHeight > rowHeight) rowHeight = btn.hitHeight;
    }
    return y + rowHeight;
  }

  private updateFinderPortraitByIndex(idx: number): void {
    const opp = this.opportunities[idx];
    if (!opp) return;

    const state = gameStore.getState();
    const dest = state.galaxy.planets.find(
      (p) => p.id === opp.destinationPlanetId,
    );
    if (!dest) return;

    const origin = state.galaxy.planets.find(
      (p) => p.id === opp.originPlanetId,
    );

    // Update mini-map for this opportunity
    if (origin && dest) {
      this.updateMiniMapForRoute(
        origin.systemId,
        dest.systemId,
        origin.id,
        dest.id,
      );
    }

    const destIndex = state.galaxy.planets.indexOf(dest);
    const shipInfo =
      opp.shipSource === "autoBuy"
        ? `Buy ${opp.shipName} (${formatCash(opp.shipCost)})`
        : opp.shipSource === "owned"
          ? opp.shipName
          : "No ship available";

    const originEmpireId = origin
      ? getEmpireForPlanet(
          origin.id,
          state.galaxy.systems,
          state.galaxy.planets,
        )
      : null;
    const destEmpireId = getEmpireForPlanet(
      dest.id,
      state.galaxy.systems,
      state.galaxy.planets,
    );
    const destEmpire = (state.galaxy.empires ?? []).find(
      (e) => e.id === destEmpireId,
    );
    const interEmpire =
      originEmpireId !== null &&
      destEmpireId !== null &&
      originEmpireId !== destEmpireId;
    const policy = destEmpireId
      ? (state.empireTradePolicies ?? ({} as Record<string, never>))[
          destEmpireId
        ]
      : undefined;
    const tariff =
      interEmpire && destEmpire ? destEmpire.tariffRate : undefined;
    const tariffTotal =
      typeof tariff === "number" && policy?.tariffSurcharge
        ? tariff + policy.tariffSurcharge
        : tariff;
    const violation =
      originEmpireId && destEmpireId
        ? checkTradePolicyViolation(
            originEmpireId,
            destEmpireId,
            opp.bestCargoType,
            state.empireTradePolicies ?? {},
          )
        : null;
    const status = opp.alreadyActive
      ? "Already active"
      : violation
        ? "\u26D4 Restricted"
        : "Open";

    this.portrait.updatePortrait(
      "planet",
      destIndex,
      `${opp.originName} → ${dest.name}`,
      [
        { label: "Cargo", value: getCargoLabel(opp.bestCargoType) },
        {
          label: "Profit/turn",
          value: formatSignedCompact(opp.estProfit),
        },
        {
          label: "Tariff",
          value:
            typeof tariffTotal === "number"
              ? `${Math.round(tariffTotal * 100)}%`
              : "\u2014",
        },
        { label: "Status", value: status },
        {
          label: "Price",
          value: `§${opp.destPrice.toFixed(0)} ${trendArrow(opp.destTrend)}`,
        },
        { label: "Dist", value: opp.distance.toFixed(1) },
        { label: "Revenue", value: formatCompact(opp.estRevenue) },
        { label: "Trips", value: opp.tripsPerTurn.toString() },
        { label: "Ship", value: shipInfo },
      ],
      { planetType: dest.type },
    );
  }

  private createRouteFromOpportunityIndex(idx: number): void {
    const opp = this.opportunities[idx];
    if (!opp) return;

    if (opp.alreadyActive) {
      const m = new Modal(this, {
        title: "Route Already Active",
        body: `You already have an active route from ${opp.originName} to ${opp.destinationName}.`,
        onOk: () => m.destroy(),
      });
      m.show();
      return;
    }

    // Create with auto-ship assignment
    const state = gameStore.getState();

    // Validate route creation (slots, empire access, trade policies, cargo locks)
    const validationError = validateRouteCreation(
      opp.originPlanetId,
      opp.destinationPlanetId,
      opp.bestCargoType,
      state,
    );
    if (validationError) {
      const m = new Modal(this, {
        title: "Cannot Create Route",
        body: validationError,
        onOk: () => m.destroy(),
      });
      m.show();
      return;
    }

    const origin = state.galaxy.planets.find(
      (p) => p.id === opp.originPlanetId,
    );
    const dest = state.galaxy.planets.find(
      (p) => p.id === opp.destinationPlanetId,
    );
    if (!origin || !dest) return;

    const distance = calculateDistance(
      origin,
      dest,
      state.galaxy.systems,
      state.hyperlanes,
      state.borderPorts,
    );

    // Deduct route license fee
    const licenseFee = calculateLicenseFee(distance, state.activeRoutes.length);
    if (state.cash < licenseFee) {
      const m2 = new Modal(this, {
        title: "Insufficient Funds",
        body: `License fee: §${licenseFee.toLocaleString("en-US")}. You only have §${Math.floor(state.cash).toLocaleString("en-US")}.`,
        onOk: () => m2.destroy(),
      });
      m2.show();
      return;
    }

    // Warn before breaching any active non-compete agreements.
    const breachWarning = this.buildNonCompeteBreachWarning(
      origin.systemId,
      dest.systemId,
    );
    if (breachWarning) {
      const confirmModal = new Modal(this, {
        title: "Non-Compete Agreement Violation",
        body: breachWarning,
        okText: "Open Route Anyway",
        cancelText: "Cancel",
        onOk: () => {
          confirmModal.destroy();
          this.commitRouteCreation(idx, origin, dest, distance, licenseFee);
        },
        onCancel: () => confirmModal.destroy(),
        closable: false,
      });
      confirmModal.show();
      return;
    }

    this.commitRouteCreation(idx, origin, dest, distance, licenseFee);
  }

  private commitRouteCreation(
    idx: number,
    origin: ReturnType<typeof gameStore.getState>["galaxy"]["planets"][number],
    dest: ReturnType<typeof gameStore.getState>["galaxy"]["planets"][number],
    distance: number,
    licenseFee: number,
  ): void {
    const opp = this.opportunities[idx];
    if (!opp) return;
    const state = gameStore.getState();

    const route = createRoute(origin.id, dest.id, distance, opp.bestCargoType);

    const updatedRoutes = [...state.activeRoutes, route];
    const updatedCash = state.cash - licenseFee;

    // Track inter-empire cargo lock
    const updatedLocks = addCargoLock(
      origin.id,
      dest.id,
      opp.bestCargoType,
      route.id,
      state.galaxy.systems,
      state.galaxy.planets,
      state.interEmpireCargoLocks,
    );

    gameStore.update({
      activeRoutes: updatedRoutes,
      interEmpireCargoLocks: updatedLocks,
      cash: updatedCash,
    });

    // Advance the tutorial when the player creates the first route themselves.
    const hud = this.scene.get("GameHUDScene") as GameHUDScene | undefined;
    hud?.fireTutorialTrigger("firstRoute");

    // Queue ambassador greetings for any empire the player hasn't visited before.
    this.queueAmbassadorGreetingsForRoute(origin.systemId, dest.systemId);
    // Breach any non-compete agreements that cover the new route's empires.
    this.checkNonCompeteBreach(origin.systemId, dest.systemId);

    const msg = `Route created: ${opp.originName} → ${opp.destinationName}.`;

    const m = new Modal(this, {
      title: "Route Created",
      body: msg,
      onOk: () => m.destroy(),
    });
    m.show();

    this.refreshFinderTable();
    this.refreshActiveTable();
  }

  private queueAmbassadorGreetingsForRoute(
    originSystemId: string,
    destSystemId: string,
  ): void {
    const s = gameStore.getState();
    const originEmpireId = s.galaxy.systems.find(
      (sys) => sys.id === originSystemId,
    )?.empireId;
    const destEmpireId = s.galaxy.systems.find(
      (sys) => sys.id === destSystemId,
    )?.empireId;

    const greeted = new Set(s.greetedEmpireIds ?? []);
    const pending = [...(s.pendingAmbassadorGreetings ?? [])];
    const seen = new Set(pending); // deduplicate within the queue
    let changed = false;

    for (const empireId of [originEmpireId, destEmpireId]) {
      if (!empireId) continue;
      if (empireId === s.playerEmpireId) continue; // skip home empire
      if (greeted.has(empireId)) continue;
      if (seen.has(empireId)) continue;
      pending.push(empireId);
      seen.add(empireId);
      greeted.add(empireId);
      changed = true;
    }

    if (changed) {
      gameStore.update({
        pendingAmbassadorGreetings: pending,
        greetedEmpireIds: [...greeted],
      });
    }
  }

  /** Returns a warning string if the route would breach any active non-compete, or null. */
  private buildNonCompeteBreachWarning(
    originSystemId: string,
    destSystemId: string,
  ): string | null {
    const s = gameStore.getState();
    if (!s.diplomacy || !s.aiCompanies?.length) return null;

    const routeEmpires = new Set<string>();
    for (const sysId of [originSystemId, destSystemId]) {
      const empireId = s.galaxy.systems.find(
        (sys) => sys.id === sysId,
      )?.empireId;
      if (empireId && empireId !== s.playerEmpireId) routeEmpires.add(empireId);
    }
    if (routeEmpires.size === 0) return null;

    const breached: string[] = [];
    for (const rival of s.aiCompanies) {
      if (rival.bankrupt) continue;
      const tags = s.diplomacy.rivalTags[rival.id] ?? [];
      const nonCompete = findTagOfKind(tags, "NonCompete");
      if (!nonCompete) continue;
      const protected_ = new Set(nonCompete.protectedEmpireIds);
      if ([...routeEmpires].some((e) => protected_.has(e))) {
        breached.push(rival.name);
      }
    }
    if (breached.length === 0) return null;

    const rivalList = breached.join(", ");
    return (
      `This route enters lanes covered by your non-compete agreement with ${rivalList}.\n\n` +
      `Proceeding will void the agreement, reduce your standing with ${breached.length === 1 ? "them" : "each of them"} by 20 points, ` +
      `and trigger a formal complaint from ${breached.length === 1 ? "their" : "their"} CEO.`
    );
  }

  private checkNonCompeteBreach(
    originSystemId: string,
    destSystemId: string,
  ): void {
    const s = gameStore.getState();
    if (!s.diplomacy || !s.aiCompanies?.length) return;

    const routeEmpires = new Set<string>();
    for (const sysId of [originSystemId, destSystemId]) {
      const empireId = s.galaxy.systems.find(
        (sys) => sys.id === sysId,
      )?.empireId;
      if (empireId && empireId !== s.playerEmpireId) routeEmpires.add(empireId);
    }
    if (routeEmpires.size === 0) return;

    let updatedTags = { ...s.diplomacy.rivalTags };
    let updatedStanding = { ...s.diplomacy.rivalStanding };
    const breachMessages: Array<{
      rivalId: string;
      kind: "breachOfAgreement";
    }> = [];

    for (const rival of s.aiCompanies) {
      if (rival.bankrupt) continue;
      const tags = updatedTags[rival.id] ?? [];
      const nonCompete = findTagOfKind(tags, "NonCompete");
      if (!nonCompete) continue;
      const protected_ = new Set(nonCompete.protectedEmpireIds);
      const breached = [...routeEmpires].some((e) => protected_.has(e));
      if (!breached) continue;

      updatedTags[rival.id] = removeTagsByKind(tags, "NonCompete");
      updatedStanding[rival.id] = Math.max(
        0,
        (updatedStanding[rival.id] ?? 50) - 20,
      );
      breachMessages.push({ rivalId: rival.id, kind: "breachOfAgreement" });
    }

    if (breachMessages.length === 0) return;

    const pending = [...(s.pendingRivalMessages ?? []), ...breachMessages];
    gameStore.update({
      pendingRivalMessages: pending,
      diplomacy: {
        ...s.diplomacy,
        rivalTags: updatedTags,
        rivalStanding: updatedStanding,
      },
    });
  }

  // ════════════════════════════════════════════════════════════════
  // ACTIVE ROUTES methods (preserved from original)
  // ════════════════════════════════════════════════════════════════

  private refreshActiveTable(): void {
    const state = gameStore.getState();

    if (
      this.selectedRouteId &&
      !state.activeRoutes.some((route) => route.id === this.selectedRouteId)
    ) {
      this.selectedRouteId = null;
    }

    const planetMap = new Map<string, string>();
    for (const p of state.galaxy.planets) {
      planetMap.set(p.id, p.name);
    }

    const rows = state.activeRoutes.map((route) => {
      let revenue: number | string = "\u2014";
      let fuelCost: number | string = "\u2014";
      let profit: number | string = "\u2014";

      if (route.paused) {
        revenue = "\u23f8 paused";
        fuelCost = 0;
        profit = 0;
      } else if (route.cargoType) {
        const rev = estimateRouteRevenue(route, state.market, state);
        const fuel = estimateRouteFuelCost(route, state.market.fuelPrice);
        revenue = rev;
        fuelCost = fuel;
        profit = rev - fuel;
      }

      const originName =
        planetMap.get(route.originPlanetId) ?? route.originPlanetId;
      const destinationName =
        planetMap.get(route.destinationPlanetId) ?? route.destinationPlanetId;

      return {
        id: route.id,
        origin: route.paused ? `\u23f8 ${originName}` : originName,
        destination: destinationName,
        distance: route.distance,
        cargoType: route.cargoType ?? "None",
        revenue,
        fuelCost,
        profit,
        paused: route.paused ?? false,
      };
    });

    this.routeTable.setRows(rows);
    this.updateSelectedRouteUi();
    this.updateCapacityDisplay();
  }

  /**
   * Update the capacity-pool readout in the active-routes header.
   * Colors the value based on utilization band:
   *   <= 0.8  \u2192 success/profit (green)
   *   <= 1.0  \u2192 accent (yellow-ish)
   *   <= 1.2  \u2192 warning (orange)
   *   >  1.2  \u2192 loss (red)
   */
  private updateCapacityDisplay(): void {
    if (!this.freightCapacityText) return;
    const state = gameStore.getState();
    const theme = getTheme();
    let usedFC = 0;
    let usedPC = 0;
    for (const route of state.activeRoutes) {
      if (route.paused) continue;
      const cost = getCapacityCostForScope(getRouteScope(route, state));
      if (route.cargoType === CargoType.Passengers) {
        usedPC += cost;
      } else {
        usedFC += cost;
      }
    }
    const totalFC = getTotalFreightCapacity(state.tech);
    const totalPC = getTotalPassengerCapacity(state.tech);

    const colorForUtil = (used: number, total: number): number => {
      if (total <= 0) return theme.colors.textDim;
      const u = used / total;
      if (u <= 0.8) return theme.colors.profit;
      if (u <= 1.0) return theme.colors.accent;
      if (u <= 1.2) return theme.colors.warning;
      return theme.colors.loss;
    };

    this.freightCapacityText.setText(`FC ${usedFC}/${totalFC}`);
    this.freightCapacityText.setColor(
      colorToString(colorForUtil(usedFC, totalFC)),
    );
    this.passengerCapacityText.setText(`PC ${usedPC}/${totalPC}`);
    this.passengerCapacityText.setColor(
      colorToString(colorForUtil(usedPC, totalPC)),
    );

    const freightMk = getFreightHullMark(state.tech);
    const passMk = getPassengerHullMark(state.tech);
    this.hullMarkText.setText(
      `Freight Hull Mk${freightMk} \u00b7 Pax Hull Mk${passMk}`,
    );
  }

  private updateSelectedRouteUi(): void {
    const theme = getTheme();
    const state = gameStore.getState();
    const route = state.activeRoutes.find(
      (entry) => entry.id === this.selectedRouteId,
    );

    const hasSelection = Boolean(route);
    this.deleteRouteButton?.setDisabled(!hasSelection);
    this.setCargoButton?.setDisabled(!hasSelection);
    this.pauseRouteButton?.setDisabled(!hasSelection);
    this.pauseRouteButton?.setLabel(route?.paused ? "Resume" : "Pause");

    if (!route) {
      this.selectedRouteSummary?.setText("Pick a route to manage it");
      this.selectedRouteHint?.setText(
        "Create a route from Route Finder, or use Create Route. Enter on a selected route opens the next useful step.",
      );
      this.portrait?.updatePortrait(
        "planet",
        0,
        "Route Command",
        [
          { label: "", value: "Pick a route in the" },
          { label: "", value: "table to see cargo," },
          { label: "", value: "tariff and profit." },
        ],
        { planetType: "frontier" },
      );
      this.miniMap?.drawEmpty();
      return;
    }

    const origin = state.galaxy.planets.find(
      (planet) => planet.id === route.originPlanetId,
    );
    const destination = state.galaxy.planets.find(
      (planet) => planet.id === route.destinationPlanetId,
    );
    const destinationIndex = destination
      ? state.galaxy.planets.indexOf(destination)
      : 0;
    if (destination) {
      const path = origin
        ? findPath(
            origin.systemId,
            destination.systemId,
            state.hyperlanes ?? [],
            state.borderPorts ?? [],
          )
        : null;
      const hops = path ? path.systems.length - 1 : 0;
      const crossings =
        path && origin ? countBorderCrossings(path, state.galaxy.systems) : 0;
      this.portrait.updatePortrait(
        "planet",
        destinationIndex,
        destination.name,
        [
          { label: "Type", value: destination.type },
          { label: "Distance", value: route.distance.toFixed(1) },
          { label: "Hops", value: hops.toString() },
          { label: "Crossings", value: crossings.toString() },
          { label: "Cargo", value: route.cargoType ?? "None" },
        ],
        { planetType: destination.type },
      );
    }

    // Update mini-map for active route
    if (origin && destination) {
      this.updateMiniMapForRoute(
        origin.systemId,
        destination.systemId,
        origin.id,
        destination.id,
      );
    }

    const routeTitle = `${origin?.name ?? "Origin"} \u2192 ${destination?.name ?? "Destination"}`;
    this.selectedRouteSummary.setText(routeTitle);

    const revenue = route.cargoType
      ? estimateRouteRevenue(route, state.market, state)
      : null;
    const fuel = route.cargoType
      ? estimateRouteFuelCost(route, state.market.fuelPrice)
      : null;
    const profit = revenue != null && fuel != null ? revenue - fuel : null;
    const profitLabel =
      profit == null
        ? "\u2014"
        : `${profit >= 0 ? "profit" : "loss"} ${formatSignedCash(profit)}`;
    this.selectedRouteHint.setText(
      `Cargo: ${route.cargoType ?? "None"}. Current estimate: ${profitLabel}. Enter adjusts cargo.`,
    );

    this.selectedRouteSummary.setColor(colorToString(theme.colors.accent));
  }

  private updateMiniMapForRoute(
    originSystemId: string,
    destSystemId: string,
    originPlanetId: string,
    destPlanetId: string,
  ): void {
    const state = gameStore.getState();
    const isInterSystem = originSystemId !== destSystemId;

    if (isInterSystem) {
      this.miniMap.drawGalaxyRoute(
        state.galaxy.systems,
        originSystemId,
        destSystemId,
        state.activeRoutes,
        state.galaxy.planets,
      );
    } else {
      const system = state.galaxy.systems.find((s) => s.id === originSystemId);
      if (!system) {
        this.miniMap.drawEmpty();
        return;
      }
      const systemPlanets = state.galaxy.planets.filter(
        (p) => p.systemId === system.id,
      );
      this.miniMap.drawSystemRoute(
        system,
        systemPlanets,
        originPlanetId,
        destPlanetId,
      );
    }
  }

  private activateSelectedRoute(): void {
    const route = gameStore
      .getState()
      .activeRoutes.find((entry) => entry.id === this.selectedRouteId);
    if (!route) {
      return;
    }

    this.showSetCargo();
  }

  private startCreateRoute(): void {
    // Map the table's selected display row back to the unfiltered opportunities
    // array via the row's `_index` field. The DataTable position alone is wrong
    // when a cargo filter is active — position 0 in the filtered view is rarely
    // index 0 in the unfiltered list.
    const selectedRow = this.finderTable?.getSelectedRow?.();
    const oppIndex =
      typeof selectedRow?.["_index"] === "number"
        ? (selectedRow["_index"] as number)
        : -1;
    const selectedOpp =
      oppIndex >= 0 && oppIndex < this.opportunities.length
        ? this.opportunities[oppIndex]
        : null;

    const initialCargoType =
      selectedOpp?.bestCargoType ?? this.finderCargoFilter ?? undefined;

    openRouteBuilder(this, {
      ui: this.ui,
      title: "Create Trade Route",
      confirmLabel: "Create Route",
      initialOriginPlanetId: selectedOpp?.originPlanetId,
      initialDestinationPlanetId: selectedOpp?.destinationPlanetId,
      initialCargoType,
      onComplete: () => {
        this.refreshFinderTable();
        this.refreshActiveTable();
      },
    });
  }

  private toggleRoutePause(): void {
    if (!this.selectedRouteId) return;
    const state = gameStore.getState();
    const route = state.activeRoutes.find((r) => r.id === this.selectedRouteId);
    if (!route) return;
    const updated = setRoutePaused(
      this.selectedRouteId,
      !route.paused,
      state.activeRoutes,
    );
    gameStore.update({ activeRoutes: updated });
    this.refreshActiveTable();
    this.refreshFinderTable();
  }

  private confirmDeleteRoute(): void {
    if (!this.selectedRouteId) {
      const noSelectModal = new Modal(this, {
        title: "No Route Selected",
        body: "Please select a route from the table first.",
        onOk: () => {
          noSelectModal.destroy();
        },
      });
      noSelectModal.show();
      return;
    }

    const modal = new Modal(this, {
      title: "Delete Route",
      body: "Are you sure you want to delete this route? Capacity slots will be freed.",
      onOk: () => {
        const freshState = gameStore.getState();
        const { routes } = deleteRoute(
          this.selectedRouteId!,
          freshState.activeRoutes,
        );
        const updatedLocks = removeCargoLocks(
          this.selectedRouteId!,
          freshState.interEmpireCargoLocks,
        );
        gameStore.update({
          activeRoutes: routes,
          interEmpireCargoLocks: updatedLocks,
        });
        this.selectedRouteId = null;
        modal.destroy();
        this.refreshFinderTable();
        this.refreshActiveTable();
      },
      onCancel: () => {
        modal.destroy();
      },
    });
    modal.show();
  }

  private showSetCargo(): void {
    if (!this.selectedRouteId) {
      const noSelectModal = new Modal(this, {
        title: "No Route Selected",
        body: "Please select a route from the table first.",
        onOk: () => {
          noSelectModal.destroy();
        },
      });
      noSelectModal.show();
      return;
    }

    const theme = getTheme();
    const cargoTypes = Object.values(CargoType) as CargoTypeValue[];
    const routeId = this.selectedRouteId;

    const layer = this.ui.openLayer({ key: "routes-set-cargo" });
    layer.createOverlay({
      alpha: 0.6,
      color: theme.colors.modalOverlay,
      closeOnPointerUp: true,
    });

    const L = getLayout();
    const panelW = 350;
    const panelH = 400;
    const panelX = (L.gameWidth - panelW) / 2;
    const panelY = (L.gameHeight - panelH) / 2;

    const cargoPanel = layer.track(
      new Panel(this, {
        x: panelX,
        y: panelY,
        width: panelW,
        height: panelH,
        title: "Set Cargo Type",
      }),
    );
    cargoPanel.setDepth(1000);

    const content = cargoPanel.getContentArea();

    const cargoList = layer.track(
      new ScrollableList(this, {
        x: panelX + content.x,
        y: panelY + content.y,
        width: content.width,
        height: content.height - 50,
        itemHeight: 36,
        keyboardNavigation: true,
        autoFocus: true,
        onCancel: () => {
          layer.destroy();
        },
        onSelect: (index: number) => {
          const selectedCargo = cargoTypes[index];
          if (!selectedCargo || !routeId) return;

          const freshState = gameStore.getState();
          const updatedRoutes = freshState.activeRoutes.map((r) =>
            r.id === routeId ? { ...r, cargoType: selectedCargo } : r,
          );
          gameStore.update({ activeRoutes: updatedRoutes });

          layer.destroy();
          this.refreshFinderTable();
          this.refreshActiveTable();
        },
      }),
    );
    cargoList.setDepth(1000);

    for (const ct of cargoTypes) {
      const itemContainer = this.add.container(0, 0);
      const itemText = this.add.text(10, 8, ct, {
        fontSize: `${theme.fonts.body.size}px`,
        fontFamily: theme.fonts.body.family,
        color: colorToString(theme.colors.text),
      });
      itemContainer.add(itemText);
      cargoList.addItem(itemContainer);
    }

    layer
      .track(
        new Button(this, {
          x: panelX + panelW - content.x - 100,
          y: panelY + panelH - 50,
          width: 100,
          label: "Close",
          onClick: () => {
            layer.destroy();
          },
        }),
      )
      .setDepth(1000);
  }
}
