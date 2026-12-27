import * as Phaser from "phaser";
import { getTheme, colorToString } from "@spacebiz/ui";
import { wrapPlayerEmpireName } from "./playerEmpireLabel.ts";

/**
 * Per-empire row data consumed by {@link GalaxySidebarPanel}. The host scene
 * derives this from `GameState.galaxy.empires` (plus `isEmpireAccessible` and
 * a per-empire system count) so the widget itself stays free of game-state
 * imports.
 */
export interface GalaxySidebarEmpireRow {
  id: string;
  name: string;
  color: number;
  systemCount: number;
  /** Tariff rate as a fraction (e.g. 0.12 for 12 %). */
  tariffRate: number;
  accessible: boolean;
}

export interface GalaxySidebarCompanyRow {
  id: string;
  name: string;
  color: number;
  rank: number;
  routeCount: number;
  isPlayer: boolean;
}

export interface GalaxySidebarData {
  systemCount: number;
  empireCount: number;
  hyperlaneCount: number;
  /** Player empire display name; falls back to "—" when unknown. */
  playerEmpireName: string;
  /** Sorted empires (host scene controls the sort order). */
  empires: GalaxySidebarEmpireRow[];
  /** Ranked companies for the interactive legend; defaults to empty. */
  companies?: GalaxySidebarCompanyRow[];
  /** Currently highlighted company id; null shows all networks. */
  activeCompanyId?: string | null;
  /** Toggle callback from a legend row (host applies the map filter). */
  onCompanyClick?: (id: string) => void;
}

export interface GalaxySidebarPanelConfig {
  x: number;
  y: number;
  width: number;
  height: number;
}

const HEADER_OFFSET_Y = 12;
/** Gap between the measured heading height and the first stat line. */
const STATS_GAP_AFTER_TITLE = 8;
const STAT_LINE_HEIGHT = 16;
const STATS_TO_EMPIRES_GAP = 8;
const EMPIRES_HEADER_TO_ROWS_GAP = 20;
const COMPANIES_HEADER_TO_ROWS_GAP = 18;
const COMPANY_ROW_HEIGHT = 16;
const EMPIRE_ROW_HEIGHT = 32;
const ROW_BOTTOM_PADDING = 24;
const ROW_BOTTOM_MARGIN = 6;
const ROW_LABEL_X = 28;
const SWATCH_X = 12;
const SWATCH_SIZE = 10;

/**
 * Sidebar widget for {@link GalaxyMapScene}. Owns its own layout so the host
 * scene can call `setSize()` on resize without rebuilding the world (the
 * previous teardown path).
 *
 * The widget renders relative to its container origin (top-left at 0,0) — the
 * host scene positions it via `setPosition`. `setSidebarData()` re-populates
 * the empire roster while keeping the panel chrome (background + headers) in
 * place; `setSize()` reflows everything in place against the new bounds.
 *
 * The setter is named `setSidebarData` (not `setData`) to avoid clashing with
 * Phaser's built-in `Container.setData(key, value)` from its DataManager.
 */
export class GalaxySidebarPanel extends Phaser.GameObjects.Container {
  private panelWidth: number;
  private panelHeight: number;
  /** Derived from the heading's measured height so font metrics cannot clip it. */
  private readonly statsOffsetY: number;
  private currentData: GalaxySidebarData | null = null;

  private bg: Phaser.GameObjects.Rectangle;
  private titleText: Phaser.GameObjects.Text;
  private statLabels: Phaser.GameObjects.Text[] = [];
  private playerEmpireText: Phaser.GameObjects.Text;
  private empiresHeader: Phaser.GameObjects.Text;
  private companiesHeader: Phaser.GameObjects.Text;

  // Replaced wholesale by renderEmpireRows() — sized by data length and
  // height-clamped, so the count varies between calls.
  private empireRowObjects: Phaser.GameObjects.GameObject[] = [];
  private companyRowObjects: Phaser.GameObjects.GameObject[] = [];
  /** Measured height of the company legend block (two-line rows). */
  private companyRowsHeight = 0;

  constructor(scene: Phaser.Scene, config: GalaxySidebarPanelConfig) {
    super(scene, config.x, config.y);
    this.panelWidth = config.width;
    this.panelHeight = config.height;

    const theme = getTheme();

    this.bg = scene.add
      .rectangle(0, 0, config.width, config.height, theme.colors.panelBg, 0.55)
      .setStrokeStyle(1, theme.colors.panelBorder, 0.4)
      .setOrigin(0, 0);
    this.add(this.bg);

    this.titleText = scene.add.text(
      SWATCH_X,
      HEADER_OFFSET_Y,
      "Galaxy Overview",
      {
        fontSize: `${theme.fonts.heading.size}px`,
        fontFamily: theme.fonts.heading.family,
        color: colorToString(theme.colors.accent),
      },
    );
    this.add(this.titleText);
    // Heading height varies with the platform's font metrics (28px locally,
    // 30px in CI) — measure it instead of assuming a fixed stats offset.
    this.statsOffsetY =
      HEADER_OFFSET_Y + this.titleText.height + STATS_GAP_AFTER_TITLE;

    // Stat label slots are kept fixed so setSidebarData() can call setText()
    // instead of recreating them on every state tick.
    for (let i = 0; i < 4; i++) {
      const t = scene.add.text(
        SWATCH_X,
        this.statsOffsetY + i * STAT_LINE_HEIGHT,
        "",
        {
          fontSize: `${theme.fonts.caption.size}px`,
          fontFamily: theme.fonts.caption.family,
          color: colorToString(theme.colors.text),
        },
      );
      this.statLabels.push(t);
      this.add(t);
    }

    // The player's empire name gets its own measured/wrapped line below the
    // "Player Empire:" caption so long generated names are never truncated.
    this.playerEmpireText = scene.add.text(
      SWATCH_X,
      this.statsOffsetY + 4 * STAT_LINE_HEIGHT,
      "",
      {
        fontSize: `${theme.fonts.caption.size}px`,
        fontFamily: theme.fonts.caption.family,
        color: colorToString(theme.colors.text),
      },
    );
    this.add(this.playerEmpireText);

    this.companiesHeader = scene.add.text(
      SWATCH_X,
      this.companiesHeaderY(),
      "COMPANIES",
      {
        fontSize: `${theme.fonts.caption.size}px`,
        fontFamily: theme.fonts.caption.family,
        color: colorToString(theme.colors.accent),
      },
    );
    this.add(this.companiesHeader);

    this.empiresHeader = scene.add.text(
      SWATCH_X,
      this.empiresHeaderY(),
      "EMPIRES",
      {
        fontSize: `${theme.fonts.caption.size}px`,
        fontFamily: theme.fonts.caption.family,
        color: colorToString(theme.colors.accent),
      },
    );
    this.add(this.empiresHeader);

    scene.add.existing(this);
  }

  override setSize(width: number, height: number): this {
    super.setSize(width, height);
    this.panelWidth = width;
    this.panelHeight = height;
    this.bg.setSize(width, height);
    this.empiresHeader.setPosition(SWATCH_X, this.empiresHeaderY());
    // Re-flow the roster against the new bounds (per-row count is
    // height-clamped so resizing can show or hide rows), and re-measure the
    // wrapped empire name against the new width.
    if (this.currentData) {
      this.setSidebarData(this.currentData);
    }
    return this;
  }

  /** Populate the panel with the latest galaxy state. */
  setSidebarData(data: GalaxySidebarData): this {
    this.currentData = data;
    const theme = getTheme();
    const maxNameWidth = this.panelWidth - SWATCH_X - 8;

    // Wrap with real glyph metrics from a scratch Text object; no char-count
    // estimate, no dropped characters from generated empire names.
    const probe = this.scene.add.text(0, 0, "", {
      fontSize: `${theme.fonts.caption.size}px`,
      fontFamily: theme.fonts.caption.family,
    });
    const wrappedName = wrapPlayerEmpireName(
      data.playerEmpireName,
      maxNameWidth,
      (text: string) => {
        probe.setText(text);
        return probe.width;
      },
    );
    probe.destroy();
    this.playerEmpireText.setText(wrappedName);

    const stats = [
      `Systems: ${data.systemCount}`,
      `Empires: ${data.empireCount}`,
      `Hyperlanes: ${data.hyperlaneCount}`,
      "Player Empire:",
    ];
    for (let i = 0; i < this.statLabels.length; i++) {
      this.statLabels[i].setText(stats[i] ?? "");
    }
    this.companiesHeader.setPosition(SWATCH_X, this.companiesHeaderY());
    this.renderCompanyRows(data);
    this.empiresHeader.setPosition(SWATCH_X, this.empiresHeaderY());
    // The company legend comes first; in a short panel it can use all the room.
    this.empiresHeader.setVisible(
      this.empiresHeaderY() + this.empiresHeader.height <=
        this.panelHeight - ROW_BOTTOM_MARGIN,
    );
    this.renderEmpireRows(data);
    return this;
  }

  private companiesHeaderY(): number {
    return (
      this.statsOffsetY +
      this.statLabels.length * STAT_LINE_HEIGHT +
      this.playerEmpireText.height +
      STATS_TO_EMPIRES_GAP
    );
  }

  private empiresHeaderY(): number {
    return (
      this.companiesHeaderY() +
      EMPIRES_HEADER_TO_ROWS_GAP +
      this.companyRowsHeight +
      8
    );
  }

  /**
   * Interactive company key: swatch + shape + name on line 1, `#rank ·
   * N routes` on line 2. Two lines (one Text with a "\n") keep the longest
   * generated company name inside the 240px sidebar column; a single line
   * overflowed the panel and printed over the map's HQ badges.
   */
  private renderCompanyRows(data: GalaxySidebarData): void {
    for (const o of this.companyRowObjects) o.destroy();
    this.companyRowObjects = [];
    const theme = getTheme();
    const rowTextWidth = this.panelWidth - ROW_LABEL_X - 8;
    const charWidth = theme.fonts.caption.size * 0.6;
    const maxNameChars = Math.max(4, Math.floor(rowTextWidth / charWidth) - 2);
    const startY = this.companiesHeaderY() + COMPANIES_HEADER_TO_ROWS_GAP;
    let cy = startY;
    const maxBottom = this.panelHeight - ROW_BOTTOM_MARGIN;
    for (const co of data.companies ?? []) {
      const active = data.activeCompanyId === co.id;
      const displayName =
        co.name.length > maxNameChars
          ? co.name.slice(0, maxNameChars - 1) + "…"
          : co.name;
      const rowText = this.scene.add
        .text(
          ROW_LABEL_X,
          cy,
          `${co.isPlayer ? "★ " : "◆ "}${displayName}\n#${co.rank} · ${co.routeCount} ${co.routeCount === 1 ? "route" : "routes"}`,
          {
            fontSize: `${theme.fonts.caption.size}px`,
            fontFamily: theme.fonts.caption.family,
            color: colorToString(
              active ? theme.colors.accent : theme.colors.text,
            ),
          },
        )
        .setAlpha(active ? 1 : 0.85);
      // Two-line rows: check the whole row, or its second line hangs out of a
      // short panel.
      if (cy + rowText.height > maxBottom) {
        rowText.destroy();
        break;
      }
      rowText.setInteractive({ useHandCursor: true });
      rowText.on("pointerdown", () => data.onCompanyClick?.(co.id));
      const shape = this.scene.add
        .rectangle(SWATCH_X + 4, cy + 6, 8, 8, co.color, 1)
        .setStrokeStyle(1, 0xffffff, 0.5)
        .setAngle(co.isPlayer ? 0 : 45);
      this.add([shape, rowText]);
      this.companyRowObjects.push(shape, rowText);
      cy += Math.max(COMPANY_ROW_HEIGHT, rowText.height + 2);
    }
    this.companyRowsHeight = cy - startY;
  }

  private renderEmpireRows(data: GalaxySidebarData): void {
    for (const o of this.empireRowObjects) o.destroy();
    this.empireRowObjects = [];

    const theme = getTheme();
    const startY = this.empiresHeaderY() + EMPIRES_HEADER_TO_ROWS_GAP;
    const maxY = this.panelHeight - ROW_BOTTOM_PADDING;
    let cy = startY;

    for (const emp of data.empires) {
      if (cy > maxY) break;

      const swatch = this.scene.add
        .rectangle(SWATCH_X, cy + 6, SWATCH_SIZE, SWATCH_SIZE, emp.color)
        .setOrigin(0, 0.5);
      this.add(swatch);
      this.empireRowObjects.push(swatch);

      const lockSuffix = emp.accessible ? "" : " 🔒";
      // Two separate nodes so stats always sit at a fixed offset regardless
      // of name length. Name is truncated to one line instead of wrapping.
      const rowTextWidth = this.panelWidth - ROW_LABEL_X - 8;
      // 12px monospace: ~7.2 px/char. Subtract lock suffix chars so the
      // combined name + lock glyph never exceeds the available column.
      const charWidth = theme.fonts.caption.size * 0.6;
      const maxNameChars = Math.max(
        4,
        Math.floor(rowTextWidth / charWidth) - lockSuffix.length,
      );
      const displayName =
        emp.name.length > maxNameChars
          ? emp.name.slice(0, maxNameChars - 1) + "…"
          : emp.name;
      const textColor = colorToString(
        emp.accessible ? theme.colors.text : theme.colors.textDim,
      );
      const alpha = emp.accessible ? 1 : 0.6;

      const nameText = this.scene.add
        .text(ROW_LABEL_X, cy, `${displayName}${lockSuffix}`, {
          fontSize: `${theme.fonts.caption.size}px`,
          fontFamily: theme.fonts.caption.family,
          color: textColor,
        })
        .setAlpha(alpha);
      this.add(nameText);
      this.empireRowObjects.push(nameText);

      const statsText = this.scene.add
        .text(
          ROW_LABEL_X,
          cy + 15,
          `${emp.systemCount} systems · ${Math.round(emp.tariffRate * 100)}% tariff`,
          {
            fontSize: `${theme.fonts.caption.size}px`,
            fontFamily: theme.fonts.caption.family,
            color: colorToString(theme.colors.textDim),
          },
        )
        .setAlpha(alpha);
      this.add(statsText);
      this.empireRowObjects.push(statsText);

      cy += EMPIRE_ROW_HEIGHT;
    }
  }
}
