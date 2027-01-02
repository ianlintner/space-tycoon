import * as Phaser from "phaser";
import { gameStore } from "../data/GameStore.ts";
import {
  getTheme,
  colorToString,
  GlassPanel,
  Button,
  DataTable,
  ScrollFrame,
  PortraitPanel,
  createStarfield,
  MilestoneOverlay,
  getLayout,
  attachReflowHandler,
} from "../ui/index.ts";
import type { StarfieldHandle } from "../ui/index.ts";
import {
  getStandings,
  formatRankDelta,
  formatStandingsChip,
} from "../game/scoring/Standings.ts";
import { rankCompanies } from "../game/scoring/ScoreCalculator.ts";
import { formatTurnShort } from "../utils/turnFormat.ts";
import { getCompanyColor } from "./galaxy2d/companyColors.ts";
import {
  buildStandingsLines,
  placeStandingsCard,
  STANDINGS_HEADER_H,
  STANDINGS_ROW_H,
} from "./turnReportStandingsRow.ts";
import { autoSave } from "../game/SaveManager.ts";
import type { TurnResult } from "../data/types.ts";
import type { GameHUDScene } from "./GameHUDScene.ts";
import { getAudioDirector } from "../audio/AudioDirector.ts";
import { setGalaxy3DVisible } from "./galaxy2d/ActiveGalaxyView.ts";
import { registerWidget } from "../../packages/spacebiz-ui/src/WidgetHooks.ts";
import {
  formatHalftimeBannerTextForStandings,
  shouldShowHalftimeBanner,
} from "../game/scoring/SprintCopy.ts";
import type { HalftimeStandings } from "../game/scoring/SprintCopy.ts";
import {
  halftimeWrapWidth,
  measureHalftimeBannerHeight,
  placeHalftimeBanner,
  TR_TAB_H,
} from "./turnReportHalftimeBanner.ts";

function formatCash(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(Math.round(amount));
  return sign + "\u00A7" + abs.toLocaleString("en-US");
}

/** Signed form reserved for profit/loss deltas: +>0, -<0, unsigned §0. */
function formatSignedCash(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded > 0 ? "+" : rounded < 0 ? "-" : "";
  return sign + "\u00A7" + Math.abs(rounded).toLocaleString("en-US");
}

function formatCompact(amount: number): string {
  const abs = Math.abs(amount);
  if (abs >= 1_000_000) return `\u00A7${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `\u00A7${(abs / 1_000).toFixed(0)}K`;
  if (abs >= 1_000) return `\u00A7${(abs / 1_000).toFixed(1)}K`;
  return `\u00A7${Math.round(abs)}`;
}

/** Grade the turn: S/A/B/C/D/F based on net-profit margin. */
function getTurnGrade(
  netProfit: number,
  revenue: number,
): { grade: string; color: number } {
  const theme = getTheme();
  const margin = revenue > 0 ? netProfit / revenue : netProfit >= 0 ? 1 : -1;
  if (margin >= 0.4) return { grade: "S", color: theme.colors.accent };
  if (margin >= 0.2) return { grade: "A", color: theme.colors.profit };
  if (margin >= 0.05) return { grade: "B", color: theme.colors.accentHover };
  if (margin >= 0) return { grade: "C", color: theme.colors.textDim };
  if (margin >= -0.15) return { grade: "D", color: theme.colors.warning };
  return { grade: "F", color: theme.colors.loss };
}

// Row spacing inside the P&L list — unchanged by the tab refactor.
const TR_PL_ROW_GAP = 20;
// TR_TAB_H (the tab strip height) lives in turnReportHalftimeBanner.ts, where
// the pure layout math pairs it with the reserved banner band.
// Height of the Continue CTA on the Turn Report (kept as a const so
// continueButtonY() and the Button config can never disagree).
const CONTINUE_BTN_HEIGHT = 38;
const CONTINUE_BTN_WIDTH = 220;

type TRTab = "financials" | "routes" | "rivals" | "world";

export class TurnReportScene extends Phaser.Scene {
  // Backdrop + structural panels.
  private backdrop?: Phaser.GameObjects.Rectangle;
  private starfield?: StarfieldHandle;
  private portrait?: PortraitPanel;
  private plPanel?: GlassPanel;
  private routePanel?: GlassPanel;
  private routeTableFrame?: ScrollFrame;
  private routeTable?: DataTable;
  private aiPanel?: GlassPanel;
  private aiTableFrame?: ScrollFrame;
  private aiTable?: DataTable;
  private marketPanel?: GlassPanel;
  private fuelLabel?: Phaser.GameObjects.Text;
  private summaryLabel?: Phaser.GameObjects.Text;
  private dipLines: Phaser.GameObjects.Text[] = [];

  // Q5 halftime milestone banner (short games only). The banner reserves its
  // own vertical band under the tab strip so panels start below it; see
  // panelSpan() / turnReportHalftimeBanner.ts.
  private halftimeLabel?: Phaser.GameObjects.Text;
  private halftimeBg?: Phaser.GameObjects.Rectangle;
  private halftimeText = "";
  /** Measured banner height for the current layout pass (0 when absent). */
  private halftimeH = 0;

  // P&L panel children (panel-relative coordinates).
  private plLabelTexts: Phaser.GameObjects.Text[] = [];
  private plValueTexts: Phaser.GameObjects.Text[] = [];
  private plRowYs: number[] = [];
  private plSepLine?: Phaser.GameObjects.Rectangle;
  private plSepY = 0;
  private plNetLabel?: Phaser.GameObjects.Text;
  private plNetValue?: Phaser.GameObjects.Text;
  private plNetRowY = 0;
  private plGradeLabel?: Phaser.GameObjects.Text;
  private plStreakBadge?: Phaser.GameObjects.Text;
  private plStreakRowY = 0;

  // Tab state.
  private activeTab: TRTab = "financials";
  private tabBgs: Partial<Record<TRTab, Phaser.GameObjects.Rectangle>> = {};
  private tabLabels: Partial<Record<TRTab, Phaser.GameObjects.Text>> = {};

  // Game-over / navigation buttons.
  private resultsButton?: Button;
  private continueButton?: Button;
  // Accent outline that marks Continue as the primary action (same treatment
  // as the main menu's primary button).
  private continueRing?: Phaser.GameObjects.Rectangle;
  // Race Standings card — a container so relayout() can reposition/resize it
  // against the current panel bounds (it used to be positioned once and went
  // offscreen after a canvas resize).
  private standingsCard?: Phaser.GameObjects.Container;
  private standingsBg?: Phaser.GameObjects.Rectangle;
  /** False when the current panel is too small to host the card. */
  private standingsFits = false;
  private standingsRows: Array<{
    swatch: Phaser.GameObjects.Rectangle;
    text: Phaser.GameObjects.Text;
  }> = [];

  constructor() {
    super({ key: "TurnReportScene" });
  }

  create(): void {
    const L = getLayout();
    const theme = getTheme();
    const state = gameStore.getState();
    getAudioDirector().setMusicState("report");

    const history = state.history;
    const lastTurn: TurnResult | undefined = history[history.length - 1];

    if (!lastTurn) {
      // Safety: should never arrive here without history, but handle gracefully
      const hud = this.scene.get("GameHUDScene") as GameHUDScene;
      hud.switchContentScene("GalaxyMapScene");
      return;
    }

    // Phaser reuses this scene instance every quarter. Drop handles that are
    // only created conditionally, so layout never reads last quarter's widgets.
    this.plStreakBadge = undefined;
    this.halftimeLabel = undefined;
    this.halftimeBg = undefined;
    this.halftimeText = "";
    this.continueButton = undefined;
    this.continueRing = undefined;
    this.resultsButton = undefined;

    // Auto-save after each completed turn so the player can resume later
    autoSave(state);

    // Hide any active 3D galaxy/system canvas at the DOM level. Phaser-side
    // backdrops cannot occlude the Three.js canvas (zIndex 2 > Phaser zIndex
    // 0), so a Phaser opaque rectangle alone is insufficient. Restored on
    // shutdown so the next content scene (GalaxyMapScene) is visible again.
    setGalaxy3DVisible(false);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      setGalaxy3DVisible(true);
    });

    // Opaque scene backdrop — defensive backup if the DOM hide is bypassed.
    this.backdrop = this.add
      .rectangle(0, 0, L.gameWidth, L.gameHeight, theme.colors.background, 1)
      .setOrigin(0, 0)
      .setDepth(-200);

    // Starfield background — handle is retained so relayout() can refit it
    // to the new canvas bounds when the window resizes.
    this.starfield = createStarfield(this);

    // -----------------------------------------------------------------------
    // Left sidebar — PortraitPanel with turn summary
    // -----------------------------------------------------------------------
    const totalCosts =
      lastTurn.fuelCosts +
      lastTurn.maintenanceCosts +
      lastTurn.loanPayments +
      lastTurn.tariffCosts +
      lastTurn.otherCosts;
    const quarter = ((lastTurn.turn - 1) % 4) + 1;
    const year = Math.ceil(lastTurn.turn / 4);
    const netColor =
      lastTurn.netProfit >= 0 ? theme.colors.profit : theme.colors.loss;

    // Standings: rank this quarter vs last (stored per-quarter in rankHistory)
    // plus the current leader.
    const standings = getStandings(state);
    const rankHistory = state.rankHistory ?? [];
    const rankDelta = formatRankDelta(
      rankHistory.length >= 2 ? rankHistory[rankHistory.length - 2] : undefined,
      standings.rank,
    );
    const leaderValue = `${standings.leaderIsPlayer ? "You" : standings.leaderName} ${formatCompact(standings.leaderNetWorth)}`;

    // ── Short-game Q5 halftime check ───────────────────────────────────────
    // A single, unmissable banner halfway through a 10-quarter campaign:
    // current rank, gap to #1, and how many quarters remain to take the lead.
    if (shouldShowHalftimeBanner(state, lastTurn.turn)) {
      this.buildHalftimeBanner(L, theme, standings, state.maxTurns);
    }

    this.portrait = new PortraitPanel(this, {
      x: L.sidebarLeft,
      y: L.contentTop,
      width: L.sidebarWidth,
      height: L.contentHeight,
    });
    this.portrait.updatePortrait(
      "event",
      lastTurn.turn,
      "Quarter Complete",
      [
        { label: "Period", value: `Q${quarter} Y${year}` },
        { label: "Revenue", value: formatCash(lastTurn.revenue) },
        {
          label: "Costs",
          value: totalCosts === 0 ? formatCash(0) : formatCash(-totalCosts),
        },
        { label: "Net Profit", value: formatSignedCash(lastTurn.netProfit) },
        {
          label: "Rank",
          value: `#${standings.rank}/${standings.of}${rankDelta ? ` ${rankDelta}` : ""}`,
        },
        { label: "Leader", value: leaderValue },
      ],
      { eventCategory: "market" },
    );

    // Manually color the net profit stat label if possible — PortraitPanel
    // doesn't support per-stat colors, so we accept the default styling here.
    void netColor; // acknowledged but not applicable via API

    // -----------------------------------------------------------------------
    // Shared panel Y: all tab panels start here (below the tab strip).
    // Only one is visible at a time; setActiveTab() toggles visibility.
    // -----------------------------------------------------------------------
    const { panelTop: panelY, panelHeight: panelH } = this.panelSpan(L);

    // ── Financials tab ───────────────────────────────────────────────────────
    this.plPanel = new GlassPanel(this, {
      x: L.mainContentLeft,
      y: panelY,
      width: L.mainContentWidth,
      height: panelH,
      title: "Quarter Summary",
    });
    const plContent = this.plPanel.getContentArea();

    const plRows: Array<{ label: string; value: string; color: number }> = [
      {
        label: "Revenue",
        value: formatCash(lastTurn.revenue),
        color: theme.colors.profit,
      },
      {
        label: "Fuel Costs",
        value: formatCash(-lastTurn.fuelCosts),
        color:
          lastTurn.fuelCosts === 0 ? theme.colors.textDim : theme.colors.loss,
      },
      {
        label: "Maintenance",
        value: formatCash(-lastTurn.maintenanceCosts),
        color:
          lastTurn.maintenanceCosts === 0
            ? theme.colors.textDim
            : theme.colors.loss,
      },
      {
        label: "Loan Interest",
        value: formatCash(-lastTurn.loanPayments),
        color:
          lastTurn.loanPayments === 0
            ? theme.colors.textDim
            : theme.colors.loss,
      },
    ];

    // Add tariff row if any tariffs were paid
    if (lastTurn.tariffCosts > 0) {
      plRows.push({
        label: "Border Tariffs",
        value: formatCash(-lastTurn.tariffCosts),
        color: theme.colors.loss,
      });
    }

    // Add hub & other costs row if any
    if (lastTurn.otherCosts > 0) {
      plRows.push({
        label: "Hub & Other",
        value: formatCash(-lastTurn.otherCosts),
        color: theme.colors.loss,
      });
    }

    let rowY = plContent.y + 4;
    for (let i = 0; i < plRows.length; i++) {
      const row = plRows[i];
      const delay = i * 90;

      const labelText = this.add
        .text(plContent.x + 8, rowY, row.label, {
          fontSize: `${theme.fonts.body.size}px`,
          fontFamily: theme.fonts.body.family,
          color: colorToString(theme.colors.text),
        })
        .setAlpha(0);
      this.plPanel.add(labelText);
      this.plLabelTexts.push(labelText);

      const valueText = this.add
        .text(plContent.x + plContent.width - 8, rowY, row.value, {
          fontSize: `${theme.fonts.value.size}px`,
          fontFamily: theme.fonts.value.family,
          color: colorToString(row.color),
        })
        .setOrigin(1, 0)
        .setAlpha(0);
      this.plPanel.add(valueText);
      this.plValueTexts.push(valueText);
      this.plRowYs.push(rowY);

      // Stagger-in: slide from left + fade
      this.tweens.add({
        targets: [labelText, valueText],
        alpha: 1,
        x: `+=18`,
        duration: 220,
        delay,
        ease: "Cubic.easeOut",
        onStart: () => {
          labelText.x -= 18;
          valueText.x -= 18;
        },
      });

      rowY += TR_PL_ROW_GAP;
    }

    // Separator line
    this.plSepY = rowY + 4;
    this.plSepLine = this.add
      .rectangle(
        plContent.x + 8,
        this.plSepY,
        plContent.width - 16,
        1,
        theme.colors.panelBorder,
      )
      .setAlpha(0.5)
      .setOrigin(0, 0.5);
    this.plPanel.add(this.plSepLine);
    rowY += 12;

    // Net profit row — animated counter
    this.plNetRowY = rowY;
    const plNetColor =
      lastTurn.netProfit >= 0 ? theme.colors.profit : theme.colors.loss;
    this.plNetLabel = this.add
      .text(plContent.x + 8, rowY, "Net Profit", {
        fontSize: `${theme.fonts.body.size}px`,
        fontFamily: theme.fonts.body.family,
        color: colorToString(theme.colors.text),
      })
      .setAlpha(0);
    this.plPanel.add(this.plNetLabel);

    this.plNetValue = this.add
      .text(plContent.x + plContent.width - 8, rowY, formatCash(0), {
        fontSize: `${theme.fonts.value.size}px`,
        fontFamily: theme.fonts.value.family,
        color: colorToString(plNetColor),
      })
      .setOrigin(1, 0)
      .setAlpha(0);
    this.plPanel.add(this.plNetValue);
    const netValue = this.plNetValue;

    // Fade in the net row after the P&L rows have appeared
    const netRevealDelay = plRows.length * 90 + 80;
    this.tweens.add({
      targets: [this.plNetLabel, netValue],
      alpha: 1,
      duration: 260,
      delay: netRevealDelay,
    });

    // Animate the counter rolling up from 0 to final value
    const counterTarget = { value: 0 };
    this.tweens.add({
      targets: counterTarget,
      value: lastTurn.netProfit,
      duration: 700,
      delay: netRevealDelay + 60,
      ease: "Cubic.easeOut",
      onUpdate: () => {
        netValue.setText(formatSignedCash(counterTarget.value));
      },
      onComplete: () => {
        netValue.setText(formatSignedCash(lastTurn.netProfit));
        // Punch-in scale on completion
        this.tweens.add({
          targets: netValue,
          scaleX: 1.2,
          scaleY: 1.2,
          duration: 120,
          yoyo: true,
          ease: "Back.easeOut",
        });
      },
    });

    // ── Performance grade badge ────────────────────────────────────────────
    // Lives in the panel title bar (top-right) so it never overlaps P&L rows.
    const { grade, color: gradeColor } = getTurnGrade(
      lastTurn.netProfit,
      lastTurn.revenue,
    );
    const titleBarH = 30;
    this.plGradeLabel = this.add
      .text(L.mainContentWidth - theme.spacing.md, titleBarH / 2, grade, {
        fontSize: "24px",
        fontFamily: theme.fonts.heading.family,
        fontStyle: "bold",
        color: "#" + gradeColor.toString(16).padStart(6, "0"),
        stroke: "#000000",
        strokeThickness: 2,
      })
      .setOrigin(1, 0.5)
      .setAlpha(0)
      .setScale(1.5);
    this.plPanel.add(this.plGradeLabel);
    this.tweens.add({
      targets: this.plGradeLabel,
      alpha: 0.85,
      scaleX: 1,
      scaleY: 1,
      duration: 320,
      delay: netRevealDelay + 700,
      ease: "Back.easeOut",
    });

    // ── Streak badge ───────────────────────────────────────────────────────
    // Sits below the Net Profit row so the fire emoji can't overlap the cash
    // value. TR_PL_H bumped to 220 to make room.
    const streakTurns = state.storyteller.consecutiveProfitTurns;
    if (streakTurns >= 2) {
      const streakText = `\uD83D\uDD25 ${streakTurns}-Turn Streak!`;
      this.plStreakRowY = rowY + theme.fonts.value.size + 8;
      this.plStreakBadge = this.add
        .text(
          plContent.x + plContent.width / 2,
          this.plStreakRowY,
          streakText,
          {
            fontSize: `${theme.fonts.caption.size}px`,
            fontFamily: theme.fonts.caption.family,
            color: colorToString(theme.colors.accent),
            stroke: "#000000",
            strokeThickness: 2,
          },
        )
        .setOrigin(0.5, 0)
        .setAlpha(0);
      this.plPanel.add(this.plStreakBadge);
      this.tweens.add({
        targets: this.plStreakBadge,
        alpha: 1,
        y: `+=0`,
        duration: 280,
        delay: netRevealDelay + 820,
      });
    }

    // ── Audio & milestone overlay ──────────────────────────────────────────
    const audio = getAudioDirector();
    const revealDelay = netRevealDelay + 700;
    this.time.delayedCall(revealDelay, () => {
      if (lastTurn.netProfit >= 0) {
        audio.sfx("milestone_profit");
        // Big profit milestone
        if (lastTurn.netProfit >= 5000) {
          MilestoneOverlay.show(
            this,
            "big_profit",
            "PROFITABLE!",
            "+" +
              "\u00A7" +
              Math.round(lastTurn.netProfit).toLocaleString("en-US"),
          );
        } else if (streakTurns >= 3) {
          MilestoneOverlay.show(
            this,
            "profit_streak",
            `\uD83D\uDD25 ${streakTurns}-TURN STREAK!`,
            "Keep the momentum going!",
          );
        }
      } else {
        audio.sfxLossSting();
        if (lastTurn.netProfit < -10000) {
          MilestoneOverlay.show(
            this,
            "loss_warning",
            "HEAVY LOSSES",
            formatSignedCash(lastTurn.netProfit) + " this turn",
          );
        }
      }
    });

    // ── Routes tab ───────────────────────────────────────────────────────────
    const routePerf = lastTurn.routePerformance;

    const planetMap = new Map<string, string>();
    for (const planet of state.galaxy.planets) {
      planetMap.set(planet.id, planet.name);
    }
    const routeLabelMap = new Map<string, string>();
    for (const route of state.activeRoutes) {
      const originName = planetMap.get(route.originPlanetId) ?? "???";
      const destName = planetMap.get(route.destinationPlanetId) ?? "???";
      routeLabelMap.set(route.id, `${originName} > ${destName}`);
    }

    this.routePanel = new GlassPanel(this, {
      x: L.mainContentLeft,
      y: panelY,
      width: L.mainContentWidth,
      height: panelH,
      title: "Top Routes",
    });

    this.routeTableFrame = new ScrollFrame(this, {
      x: L.mainContentLeft + 10,
      y: panelY + 38,
      width: L.mainContentWidth - 20,
      height: panelH - 44,
    });
    this.routeTable = new DataTable(this, {
      x: 0,
      y: 0,
      width: L.mainContentWidth - 20,
      height: panelH - 44,
      contentSized: true,
      columns: [
        { key: "route", label: "Route", width: 280 },
        { key: "trips", label: "Trips", width: 70, align: "right" },
        {
          key: "revenue",
          label: "Revenue",
          width: 180,
          align: "right",
          format: (v) => formatCash(v as number),
          colorFn: () => theme.colors.profit,
        },
        {
          key: "margin",
          label: "Margin",
          width: 170,
          align: "right",
          format: (v) => formatSignedCash(v as number),
          colorFn: (v) =>
            (v as number) >= 0 ? theme.colors.profit : theme.colors.loss,
        },
      ],
    });

    // Show all routes (tab has full height — no cap needed).
    const routeRows = routePerf
      .map((rp) => ({
        route: routeLabelMap.get(rp.routeId) ?? rp.routeId,
        trips: rp.trips,
        revenue: rp.revenue,
        margin: rp.revenue - rp.fuelCost,
      }))
      .sort((a, b) => b.revenue - a.revenue);
    this.routeTableFrame.setContent(this.routeTable);
    this.routeTable.setRows(routeRows);

    // ── Rivals tab ───────────────────────────────────────────────────────────
    const aiSummaries = lastTurn.aiSummaries ?? [];
    if (aiSummaries.length > 0) {
      this.aiPanel = new GlassPanel(this, {
        x: L.mainContentLeft,
        y: panelY,
        width: L.mainContentWidth,
        height: panelH,
        title: "Rival Snapshot",
      });

      this.aiTableFrame = new ScrollFrame(this, {
        x: L.mainContentLeft + 10,
        y: panelY + 38,
        width: L.mainContentWidth - 20,
        height: panelH - 44,
      });
      this.aiTable = new DataTable(this, {
        x: 0,
        y: 0,
        width: L.mainContentWidth - 20,
        height: panelH - 44,
        contentSized: true,
        columns: [
          { key: "name", label: "Company", width: 300 },
          {
            key: "cash",
            label: "Cash",
            width: 180,
            align: "right",
            format: (v) => formatCash(v as number),
          },
          { key: "routes", label: "Routes", width: 100, align: "right" },
          { key: "status", label: "Status", width: 160 },
        ],
      });

      // Show all rivals (tab has full height — no cap needed).
      const aiRows = aiSummaries
        .map((s) => ({
          name: s.companyName,
          cash: s.cashAtEnd,
          routes: s.routeCount,
          status: s.bankrupt ? "BANKRUPT" : "Active",
        }))
        .sort((a, b) => b.cash - a.cash);
      this.aiTableFrame.setContent(this.aiTable);
      this.aiTable.setRows(aiRows);
    }

    // ── World tab: Market Changes + Diplomatic Activity ──────────────────────
    this.marketPanel = new GlassPanel(this, {
      x: L.mainContentLeft,
      y: panelY,
      width: L.mainContentWidth,
      height: panelH,
      title: "Market Changes",
    });
    const mpContent = this.marketPanel.getContentArea();

    // Fuel price (left) + cargo/passenger totals as a single inline summary
    // line (right). Earlier the cargo grid + passengers stretched the panel
    // beyond its 72px height — they now condense into a single caption that
    // fits the available content area.
    const fuelText = `Fuel price: ${formatCash(state.market.fuelPrice)} (${state.market.fuelTrend})`;
    this.fuelLabel = this.add.text(mpContent.x + 8, mpContent.y + 4, fuelText, {
      fontSize: `${theme.fonts.body.size}px`,
      fontFamily: theme.fonts.body.family,
      color: colorToString(theme.colors.text),
      wordWrap: { width: mpContent.width / 2 - 8 },
    });
    this.marketPanel.add(this.fuelLabel);

    const cargoEntries = Object.entries(lastTurn.cargoDelivered)
      .filter(([, amount]) => amount > 0)
      .sort((a, b) => (b[1] as number) - (a[1] as number));
    const totalCargo = cargoEntries.reduce(
      (acc, [, amount]) => acc + (amount as number),
      0,
    );
    const summaryParts: string[] = [];
    if (totalCargo > 0) {
      const top = cargoEntries
        .slice(0, 2)
        .map(([t, a]) => `${t}: ${(a as number).toLocaleString("en-US")}`)
        .join(" · ");
      summaryParts.push(`Cargo ${totalCargo.toLocaleString("en-US")} (${top})`);
    }
    if (lastTurn.passengersTransported > 0) {
      summaryParts.push(
        `Pax ${lastTurn.passengersTransported.toLocaleString("en-US")}`,
      );
    }
    if (summaryParts.length > 0) {
      this.summaryLabel = this.add.text(
        mpContent.x + mpContent.width - 8,
        mpContent.y + 4,
        summaryParts.join("  ·  "),
        {
          fontSize: `${theme.fonts.caption.size}px`,
          fontFamily: theme.fonts.caption.family,
          color: colorToString(theme.colors.textDim),
          wordWrap: { width: mpContent.width / 2 - 8 },
        },
      );
      this.summaryLabel.setOrigin(1, 0);
      this.marketPanel.add(this.summaryLabel);
    }

    // Diplomatic Activity lives inside the World tab (below Market Changes).
    const diplomacyDigest = state.turnReport?.diplomacyDigest ?? [];
    if (diplomacyDigest.length > 0) {
      const mpContent = this.marketPanel!.getContentArea();
      // Accumulate Y from each text's actual rendered height so wrapped
      // multi-line items don't overlap the bullet below them.
      let dipCy = mpContent.y + 48; // below fuel/cargo lines
      for (const line of diplomacyDigest) {
        const lineLabel = this.add.text(mpContent.x + 8, dipCy, `• ${line}`, {
          fontSize: `${theme.fonts.body.size}px`,
          fontFamily: theme.fonts.body.family,
          color: colorToString(theme.colors.text),
          wordWrap: { width: mpContent.width - 16 },
        });
        this.marketPanel!.add(lineLabel);
        this.dipLines.push(lineLabel);
        dipCy += lineLabel.height + 4;
      }
    }

    // ── Race Standings card (Financials, lower-right) ────────────────────────
    this.buildRaceStandings(state);

    // Prominent non-mutating Continue CTA. It only navigates; the turn has
    // already been advanced by TurnSimulator before this report was opened.
    if (!state.gameOver) {
      this.continueRing = this.add
        .rectangle(0, 0, CONTINUE_BTN_WIDTH + 8, CONTINUE_BTN_HEIGHT + 8)
        .setOrigin(0, 0)
        .setStrokeStyle(2, theme.colors.accent, 0.85)
        .setDepth(19);
      this.continueButton = new Button(this, {
        x: L.mainContentLeft + (L.mainContentWidth - CONTINUE_BTN_WIDTH) / 2,
        y: this.continueButtonY(L),
        width: CONTINUE_BTN_WIDTH,
        height: CONTINUE_BTN_HEIGHT,
        label: `Continue to ${formatTurnShort(state.turn)} ▶`,
        testId: "btn-report-continue",
        fontSize: 14,
        onClick: () => {
          const hud = this.scene.get("GameHUDScene") as GameHUDScene;
          hud.switchContentScene("GalaxyMapScene");
        },
      });
      this.continueButton.setDepth(20);
    }

    // ── Tab strip ────────────────────────────────────────────────────────────
    this.buildTabStrip(L.mainContentLeft, L.contentTop, L.mainContentWidth);
    this.setActiveTab("financials");

    // -----------------------------------------------------------------------
    // Quarter summary is non-blocking — players can navigate freely.
    // The only forced flow is GameOver (View Results button).
    // -----------------------------------------------------------------------
    if (state.gameOver) {
      this.resultsButton = new Button(this, {
        x: L.gameWidth / 2 - 80,
        y: panelY + panelH + 8,
        width: 160,
        height: 40,
        label: "View Results",
        onClick: () => {
          // GameOverScene is full-screen. Stop the HUD first so its queued
          // dialogue/adviser modals are torn down (SceneUiDirector shutdown)
          // instead of firing into a dead scene after the hand-off.
          if (this.scene.isActive("GameHUDScene")) {
            this.scene.stop("GameHUDScene");
          }
          this.scene.start("GameOverScene");
        },
      });
    } else {
      if (state.phase !== "planning") {
        gameStore.update({ phase: "planning" });
      }
    }

    this.relayout();
    attachReflowHandler(this, () => this.relayout());
  }

  /**
   * Build the Q5 halftime banner in its own band under the tab strip. The
   * banner is created once (the scene is reused every quarter) and its
   * measured height becomes the reserve that panels start below — see
   * `halftimeBandHeight()` and `relayout()`.
   */
  private buildHalftimeBanner(
    L: ReturnType<typeof getLayout>,
    theme: ReturnType<typeof getTheme>,
    standings: HalftimeStandings,
    maxTurns: number,
  ): void {
    // One wiring path from the getStandings snapshot to the copy, so the
    // sole-leader / tied / chasing branch is locked by a unit test.
    const text = formatHalftimeBannerTextForStandings(standings, maxTurns);
    this.halftimeText = text;
    this.halftimeBg = this.add
      .rectangle(
        0,
        0,
        L.mainContentWidth - 16,
        34,
        theme.colors.background,
        0.94,
      )
      .setStrokeStyle(2, theme.colors.warning, 0.9)
      .setDepth(28);
    this.halftimeLabel = this.add
      .text(0, 0, text, {
        fontSize: `${theme.fonts.body.size}px`,
        fontFamily: theme.fonts.body.family,
        color: colorToString(theme.colors.warning),
        align: "center",
        wordWrap: { width: L.mainContentWidth - 32 },
      })
      .setOrigin(0.5, 0.5)
      .setDepth(29);
    // Size the reserve from the rendered text so a wrapped banner still clears
    // the panel titles underneath it (same math as the resize path).
    this.halftimeH = measureHalftimeBannerHeight(this.halftimeLabel.height);
    const self = this;
    const unregister = registerWidget({
      testId: "sprint-halftime-banner",
      kind: "button",
      get label() {
        return self.halftimeText;
      },
      scene: this,
      invoke: () => {},
      isEnabled: () => false,
      isVisible: () => self.halftimeLabel?.visible ?? false,
    });
    if (unregister) this.events.once(Phaser.Scenes.Events.SHUTDOWN, unregister);
  }

  /**
   * Place the Q5 banner inside its reserved band (between the tab strip and
   * the panel row) and refresh its measured height + wrap width for the
   * current canvas width. A no-op when this run has no banner.
   */
  private layoutHalftimeBanner(L: ReturnType<typeof getLayout>): void {
    if (!this.halftimeLabel || !this.halftimeBg) return;
    // Re-measure after a resize: narrower canvases wrap the text taller. Set
    // the wrap width first (it depends only on the content width), re-render
    // the text at that width, then place the box and label from the measured
    // height via the pure helper (see turnReportHalftimeBanner.ts).
    this.halftimeLabel.setWordWrapWidth(halftimeWrapWidth(L));
    this.halftimeLabel.setText(this.halftimeText);
    const placed = placeHalftimeBanner(L, true, this.halftimeLabel.height);
    this.halftimeH = placed.height;
    this.halftimeBg
      .setPosition(placed.cx, placed.cy)
      .setSize(placed.width, placed.height);
    this.halftimeLabel.setPosition(placed.cx, placed.cy);
  }

  /**
   * Top and height of the tab panel row — delegated to the pure layout helper
   * so the banner band, the panel row and the Continue button all read the
   * same numbers (panel bottom == content box bottom, i.e. the ticker top).
   */
  private panelSpan(L: ReturnType<typeof getLayout>): {
    panelTop: number;
    panelHeight: number;
  } {
    const placed = placeHalftimeBanner(
      L,
      Boolean(this.halftimeLabel),
      this.halftimeH,
    );
    return { panelTop: placed.panelTop, panelHeight: placed.panelHeight };
  }

  private buildTabStrip(x: number, y: number, width: number): void {
    const theme = getTheme();
    const tabs: Array<{ id: TRTab; label: string }> = [
      { id: "financials", label: "Financials" },
      { id: "routes", label: "Routes" },
      { id: "rivals", label: "Rivals" },
      { id: "world", label: "World" },
    ];
    const tabW = Math.floor(width / tabs.length);

    const strip = this.add.container(x, y);

    const stripBg = this.add
      .rectangle(0, 0, width, TR_TAB_H, theme.colors.headerBg, 0.9)
      .setOrigin(0, 0);
    strip.add(stripBg);

    tabs.forEach(({ id, label }, i) => {
      const tx = i * tabW;
      const isActive = id === this.activeTab;

      const bg = this.add
        .rectangle(
          tx,
          0,
          tabW,
          TR_TAB_H,
          isActive ? theme.colors.panelBg : theme.colors.headerBg,
          isActive ? 1 : 0.6,
        )
        .setOrigin(0, 0)
        .setInteractive({ useHandCursor: true });

      const indicator = this.add
        .rectangle(tx, TR_TAB_H - 2, tabW, 2, theme.colors.accent)
        .setOrigin(0, 0)
        .setVisible(isActive);

      const text = this.add
        .text(tx + tabW / 2, TR_TAB_H / 2, label, {
          fontSize: `${theme.fonts.caption.size}px`,
          fontFamily: theme.fonts.caption.family,
          color: colorToString(
            isActive ? theme.colors.accent : theme.colors.textDim,
          ),
        })
        .setOrigin(0.5, 0.5);

      bg.on("pointerover", () => {
        if (id !== this.activeTab) bg.setFillStyle(theme.colors.buttonHover);
      });
      bg.on("pointerout", () => {
        if (id !== this.activeTab) {
          bg.setFillStyle(theme.colors.headerBg);
          bg.setAlpha(0.6);
        }
      });
      bg.on("pointerup", () => this.setActiveTab(id));

      this.tabBgs[id] = bg;
      this.tabLabels[id] = text;
      strip.add([bg, indicator, text]);
    });
  }

  /**
   * Build the Race Standings card as a container so `relayout()` can place it
   * inside the current Financials panel bounds. Rows are laid out relative to
   * the container origin; `relayoutStandingsCard()` sets the container's
   * position and the background width/height.
   *
   * Standings are computed from the same scored rankings the rest of the game
   * uses (`rankCompanies`), so a rival leading shows its true margin over #2.
   */
  private buildRaceStandings(
    state: ReturnType<typeof gameStore.getState>,
  ): void {
    const theme = getTheme();
    const rankings = rankCompanies(state);
    const standings = getStandings(state);
    const history = state.rankHistory ?? [];
    const prevRank =
      history.length >= 2 ? history[history.length - 2] : undefined;

    const card = this.add.container(0, 0).setDepth(10);
    const bg = this.add
      .rectangle(0, 0, 10, 10, theme.colors.headerBg, 0.96)
      .setOrigin(0, 0)
      .setStrokeStyle(1, theme.colors.accent, 0.55);
    card.add(bg);
    const title = this.add
      .text(8, 5, `Race Standings · ${formatStandingsChip(standings)}`, {
        fontSize: "11px",
        fontFamily: theme.fonts.caption.family,
        color: colorToString(theme.colors.accent),
      })
      .setDepth(11);
    card.add(title);

    const rows: typeof this.standingsRows = [];
    buildStandingsLines(rankings, prevRank).forEach((line, i) => {
      const y = STANDINGS_HEADER_H + i * STANDINGS_ROW_H;
      const swatch = this.add
        .rectangle(12, y + 7, 8, 8, getCompanyColor(line.companyId))
        .setAngle(line.isPlayer ? 0 : 45)
        .setDepth(11);
      const text = this.add
        .text(22, y, line.text, {
          fontSize: "12px",
          fontFamily: theme.fonts.caption.family,
          color: colorToString(
            line.isPlayer ? theme.colors.accent : theme.colors.text,
          ),
        })
        .setDepth(11);
      card.add([swatch, text]);
      rows.push({ swatch, text });
    });

    this.standingsCard = card;
    this.standingsBg = bg;
    this.standingsRows = rows;
  }

  /**
   * Fit the Race Standings card into the Financials panel, or hide it when the
   * panel is too small. Runs on every layout pass, whichever tab is open.
   */
  private relayoutStandingsCard(
    L: ReturnType<typeof getLayout>,
    panelY: number,
    panelH: number,
    continueTop: number,
  ): void {
    // Last financial line (panel-local Y), so the card never covers a value.
    const lastLineY = this.plStreakBadge ? this.plStreakRowY : this.plNetRowY;
    const slot = placeStandingsCard({
      rowCount: this.standingsRows.length,
      panelX: L.mainContentLeft,
      panelY,
      panelW: L.mainContentWidth,
      panelH,
      continueTop,
      contentBottom: panelY + lastLineY + 24,
    });
    this.standingsFits = slot !== null;
    if (slot) {
      this.standingsCard?.setPosition(slot.x, slot.y);
      this.standingsBg?.setSize(slot.width, slot.height);
    }
    this.syncStandingsVisibility();
  }

  private syncStandingsVisibility(): void {
    this.standingsCard?.setVisible(
      this.standingsFits && this.activeTab === "financials",
    );
  }

  private setActiveTab(tab: TRTab): void {
    const theme = getTheme();
    this.activeTab = tab;

    this.plPanel?.setVisible(tab === "financials");
    this.syncStandingsVisibility();
    this.continueButton?.setVisible(tab === "financials");
    this.continueRing?.setVisible(tab === "financials");
    this.routePanel?.setVisible(tab === "routes");
    this.routeTableFrame?.setVisible(tab === "routes");
    this.aiPanel?.setVisible(tab === "rivals");
    this.aiTableFrame?.setVisible(tab === "rivals");
    this.marketPanel?.setVisible(tab === "world");

    // Update tab button highlight.
    for (const [id, bg] of Object.entries(this.tabBgs) as Array<
      [TRTab, Phaser.GameObjects.Rectangle]
    >) {
      const active = id === tab;
      bg.setFillStyle(active ? theme.colors.panelBg : theme.colors.headerBg);
      bg.setAlpha(active ? 1 : 0.6);
    }
    for (const [id, label] of Object.entries(this.tabLabels) as Array<
      [TRTab, Phaser.GameObjects.Text]
    >) {
      label.setColor(
        colorToString(id === tab ? theme.colors.accent : theme.colors.textDim),
      );
    }
  }

  private relayout(): void {
    const L = getLayout();
    const theme = getTheme();

    // Backdrop covers the full canvas.
    this.backdrop?.setPosition(0, 0).setSize(L.gameWidth, L.gameHeight);

    // Reserve the banner band first: its measured height positions the tab
    // panels below it (and is 0 on runs without a banner).
    this.layoutHalftimeBanner(L);

    // Refit the starfield to the new canvas size. Stars are randomly placed,
    // so the handle internally tears down + rebuilds with the new bounds —
    // visually equivalent to the original field at the new size.
    this.starfield?.setSize(L.gameWidth, L.gameHeight);

    // Sidebar portrait — setPosition before setSize.
    this.portrait?.setPosition(L.sidebarLeft, L.contentTop);
    this.portrait?.setSize(L.sidebarWidth, L.contentHeight);

    // All tab panels share the same position — only one is visible at a time.
    const { panelTop: panelY, panelHeight: panelH } = this.panelSpan(L);

    // Financials panel.
    if (this.plPanel) {
      this.plPanel.setPosition(L.mainContentLeft, panelY);
      this.plPanel.setSize(L.mainContentWidth, panelH);
      const plContent = this.plPanel.getContentArea();

      for (let i = 0; i < this.plLabelTexts.length; i++) {
        const y = this.plRowYs[i];
        this.plLabelTexts[i].setPosition(plContent.x + 8, y);
        this.plValueTexts[i].setPosition(plContent.x + plContent.width - 8, y);
      }
      this.plSepLine?.setPosition(plContent.x + 8, this.plSepY);
      this.plSepLine?.setSize(plContent.width - 16, 1);
      this.plNetLabel?.setPosition(plContent.x + 8, this.plNetRowY);
      this.plNetValue?.setPosition(
        plContent.x + plContent.width - 8,
        this.plNetRowY,
      );
      this.plGradeLabel?.setPosition(
        L.mainContentWidth - theme.spacing.md,
        30 / 2,
      );
      this.plStreakBadge?.setPosition(
        plContent.x + plContent.width / 2,
        this.plStreakRowY,
      );
    }

    // Routes panel + table.
    if (this.routePanel) {
      this.routePanel.setPosition(L.mainContentLeft, panelY);
      this.routePanel.setSize(L.mainContentWidth, panelH);
    }
    if (this.routeTableFrame) {
      this.routeTableFrame.setPosition(L.mainContentLeft + 10, panelY + 38);
      this.routeTableFrame.setSize(L.mainContentWidth - 20, panelH - 44);
    }
    this.routeTable?.setSize(L.mainContentWidth - 20, panelH - 44);

    // Rivals panel + table.
    if (this.aiPanel) {
      this.aiPanel.setPosition(L.mainContentLeft, panelY);
      this.aiPanel.setSize(L.mainContentWidth, panelH);
    }
    if (this.aiTableFrame) {
      this.aiTableFrame.setPosition(L.mainContentLeft + 10, panelY + 38);
      this.aiTableFrame.setSize(L.mainContentWidth - 20, panelH - 44);
    }
    this.aiTable?.setSize(L.mainContentWidth - 20, panelH - 44);

    // World panel (Market Changes + Diplomacy lines inline).
    if (this.marketPanel) {
      this.marketPanel.setPosition(L.mainContentLeft, panelY);
      this.marketPanel.setSize(L.mainContentWidth, panelH);
      const mpContent = this.marketPanel.getContentArea();
      this.fuelLabel?.setPosition(mpContent.x + 8, mpContent.y + 4);
      this.summaryLabel?.setPosition(
        mpContent.x + mpContent.width - 8,
        mpContent.y + 4,
      );
    }

    // Game-over button (below active panel).
    this.resultsButton?.setPosition(L.gameWidth / 2 - 80, panelY + panelH + 8);
    const continueY = this.continueButtonY(L);
    const continueX =
      L.mainContentLeft + (L.mainContentWidth - CONTINUE_BTN_WIDTH) / 2;
    this.continueButton?.setPosition(continueX, continueY);
    this.continueRing?.setPosition(continueX - 4, continueY - 4);
    // Fit the Race Standings card into the Financials panel above the CTA
    // (the card is built once; resize must re-place it inside bounds).
    this.relayoutStandingsCard(L, panelY, panelH, continueY - 4);
  }

  /**
   * Top Y for the Continue button: bottom-center of the content area, but
   * never spilling into the HUD news ticker strip that sits under the
   * content (`hudBottomBarTop`). Computed on every layout pass.
   */
  private continueButtonY(L: ReturnType<typeof getLayout>): number {
    const { panelTop: panelY, panelHeight: panelH } = this.panelSpan(L);
    const lowest = panelY + panelH - CONTINUE_BTN_HEIGHT - 10;
    const tickerSafe = L.hudBottomBarTop - CONTINUE_BTN_HEIGHT - 10;
    return Math.min(lowest, tickerSafe);
  }
}
