import * as Phaser from "phaser";
import { getTheme, colorToString } from "./Theme.ts";
import { playUiSfx } from "./UiSound.ts";
import { applyClippingMask } from "./MaskUtils.ts";
import { touchSize } from "./TouchTarget.ts";
import { createFocusRing, FocusManager } from "./foundation/FocusManager.ts";
import type { Focusable } from "./foundation/FocusManager.ts";

export interface ColumnDef {
  key: string;
  label: string;
  /** Base / minimum width in pixels. Always required. */
  width: number;
  /**
   * Optional grow factor. When the table's outer width exceeds the sum of
   * configured `width`s, the surplus is distributed across columns with
   * `flex > 0` proportionally to their flex value. Columns with no `flex`
   * (or `flex: 0`) keep their pixel `width`. Default: 0 (fixed).
   */
  flex?: number;
  align?: "left" | "center" | "right";
  sortable?: boolean;
  format?: (value: unknown) => string;
  colorFn?: (value: unknown) => number | null;
  /** Texture key for an icon displayed in the column header (left of label). */
  headerIcon?: string;
  /** Optional tint color for the header icon (defaults to accent). */
  headerIconTint?: number;
  /** Return a texture key to display an icon in each cell (left of text). */
  iconFn?: (value: unknown, row?: Record<string, unknown>) => string | null;
  /** Return a tint color for the cell icon (defaults to text color). */
  iconTintFn?: (value: unknown, row?: Record<string, unknown>) => number | null;
}

export interface DataTableConfig {
  x: number;
  y: number;
  width: number;
  height: number;
  columns: ColumnDef[];
  onRowSelect?: (rowIndex: number, rowData: Record<string, unknown>) => void;
  onRowActivate?: (rowIndex: number, rowData: Record<string, unknown>) => void;
  onCancel?: () => void;
  keyboardNavigation?: boolean;
  autoFocus?: boolean;
  emptyStateText?: string;
  emptyStateHint?: string;
  /** Per-row alpha (0–1). Return < 1 to dim unavailable rows. Default: 0.95. */
  rowAlphaFn?: (row: Record<string, unknown>) => number;
  /** Return a tooltip string for a row, or null for no tooltip. */
  rowTooltipFn?: (row: Record<string, unknown>) => string | null;
  /**
   * When true, DataTable renders all rows at natural height with no internal
   * scrolling, mask, or wheel handling — suitable for nesting inside a
   * `ScrollFrame`. The table's `height` config is treated as a *maximum*
   * for layout sizing only; actual rendered height comes from
   * `contentHeight`. Defaults to false (legacy scrollable mode).
   */
  contentSized?: boolean;
}

export class DataTable
  extends Phaser.GameObjects.Container
  implements Focusable
{
  private columns: ColumnDef[];
  private rows: Record<string, unknown>[] = [];
  private headerContainer: Phaser.GameObjects.Container;
  private bodyContainer: Phaser.GameObjects.Container;
  private scrollY = 0;
  private maxScroll = 0;
  private tableConfig: DataTableConfig;
  // Read the layout at render time (not construction time) so a reflow after
  // the table is created still produces finger-sized rows.
  private get rowHeight(): number {
    return touchSize(32);
  }
  private headerHeight = 36;
  /** Row height the body was last rendered at (re-rendered if it changes). */
  private renderedRowHeight = -1;
  private sortKey: string | null = null;
  private sortAsc = true;
  private selectedRowIndex = -1;
  private selectedRowIndicator: Phaser.GameObjects.Rectangle | null = null;
  private maskShape: Phaser.GameObjects.Graphics | null = null;
  private renderedRows: Record<string, unknown>[] = [];
  /**
   * Tracks per-row child GameObjects so we can manually hide/crop rows that
   * fall outside the visible viewport when scrolled. This is a belt-and-
   * suspenders defense in addition to the WebGL filter mask, because
   * filter masks on nested Containers can occasionally fail to clip
   * descendants in Phaser 4 (transform staleness across multiple parent
   * Containers, RT cache invalidation lag, etc.). Manual clipping is
   * unconditional and guarantees rows never render outside the table frame.
   *
   * In contentSized mode, `viewportActive` tracks whether the row's
   * interactive hit area is currently enabled. Rows that have scrolled
   * above/below the ScrollFrame viewport are disabled so their invisible
   * rectangles can't block pointer events on UI elements outside the table.
   */
  private rowEntries: {
    top: number;
    height: number;
    bg: Phaser.GameObjects.Rectangle;
    children: Phaser.GameObjects.GameObject[];
    viewportActive: boolean;
  }[] = [];
  private hasKeyboardFocus = false;
  private readonly keyboardNavigationEnabled: boolean;
  private destroyed = false;
  private focusRing: Phaser.GameObjects.Rectangle | null = null;
  private focusManager: FocusManager | null = null;
  private readonly contentSized: boolean;
  private scrollTrack: Phaser.GameObjects.Rectangle | null = null;
  private scrollThumb: Phaser.GameObjects.Rectangle | null = null;
  private canvasWheelHandler: ((e: WheelEvent) => void) | null = null;
  /**
   * In contentSized mode, this is the natural height of the rendered table
   * (header + body). ScrollFrame reads it via the `contentHeight` getter on
   * the Container so it doesn't need a Phaser bounds traversal.
   */
  private _contentHeight = 0;

  // ── Inline row tooltip ──
  private rowTooltipContainer: Phaser.GameObjects.Container | null = null;
  private rowTooltipBorder: Phaser.GameObjects.Rectangle | null = null;
  private rowTooltipBg: Phaser.GameObjects.Rectangle | null = null;
  private rowTooltipLabel: Phaser.GameObjects.Text | null = null;
  private rowTooltipTimer: Phaser.Time.TimerEvent | null = null;

  constructor(scene: Phaser.Scene, config: DataTableConfig) {
    super(scene, config.x, config.y);
    this.tableConfig = config;
    this.columns = this.expandColumns(config.columns, config.width);
    this.keyboardNavigationEnabled = config.keyboardNavigation ?? false;
    this.contentSized = config.contentSized ?? false;

    this.focusRing = createFocusRing(scene, config.width, config.height);
    this.add(this.focusRing);
    this.focusManager = FocusManager.forScene(scene);
    this.focusManager.register(this);

    this.bodyContainer = scene.add.container(0, this.headerHeight);
    this.add(this.bodyContainer);

    this.headerContainer = scene.add.container(0, 0);
    this.add(this.headerContainer);

    // In contentSized mode the parent ScrollFrame owns scrolling and the
    // DataTable moves in world space as the frame scrolls. Creating an
    // interactive hit-area here would let it drift above the table viewport
    // and silently block pointer events on UI outside (e.g. dropdown filters).
    // Row pointerdown handlers already call focus(), so we need no fallback.
    if (!this.contentSized) {
      const wheelHitArea = scene.add
        .rectangle(0, 0, config.width, config.height, 0x000000, 0)
        .setOrigin(0, 0)
        .setInteractive(
          new Phaser.Geom.Rectangle(0, 0, config.width, config.height),
          Phaser.Geom.Rectangle.Contains,
        );
      wheelHitArea.on("pointerdown", () => {
        this.focusManager?.setFocus(this);
      });
      this.addAt(wheelHitArea, 0);
      wheelHitArea.setData("consumesWheel", true);
    }

    // Mask + scroll indicator + canvas wheel are skipped in contentSized
    // mode — the parent ScrollFrame owns those concerns, and DataTable would
    // otherwise create a competing mask layer that defeats the whole point
    // of the refactor.
    if (!this.contentSized) {
      this.maskShape = scene.make.graphics({});
      this.maskShape.fillStyle(0xffffff);
      this.maskShape.fillRect(
        0,
        this.headerHeight,
        config.width,
        config.height - this.headerHeight,
      );
      this.maskShape.setPosition(config.x, config.y);
      applyClippingMask(this.bodyContainer, this.maskShape);

      const trackHeight = config.height - this.headerHeight;
      const scrollBarWidth = 4;
      const scrollTheme = getTheme();
      this.scrollTrack = scene.add
        .rectangle(
          config.width - scrollBarWidth,
          this.headerHeight,
          scrollBarWidth,
          trackHeight,
          scrollTheme.colors.panelBorder,
        )
        .setOrigin(0, 0)
        .setAlpha(0);
      this.add(this.scrollTrack);

      this.scrollThumb = scene.add
        .rectangle(
          config.width - scrollBarWidth,
          this.headerHeight,
          scrollBarWidth,
          40,
          scrollTheme.colors.accent,
        )
        .setOrigin(0, 0)
        .setAlpha(0);
      this.add(this.scrollThumb);

      this.scene.events.on("preupdate", this.syncMaskPosition, this);
      this.setupCanvasWheelListener();
    }

    this.renderHeader();

    if (this.keyboardNavigationEnabled) {
      this.scene.input.keyboard?.on("keydown", this.handleKeyDown, this);
      if (config.autoFocus) {
        this.focusManager?.setFocus(this);
      }
    }

    scene.add.existing(this);
  }

  /** Check visibility through the entire parent Container chain. */
  private isVisibleInWorld(): boolean {
    let node: Phaser.GameObjects.Container | undefined = this;
    while (node) {
      if (!node.visible) return false;
      node = node.parentContainer ?? undefined;
    }
    return true;
  }

  /**
   * Expand column widths proportionally to fill the available table width.
   *
   * When any column declares `flex`, this proportional scaling is skipped:
   * configured widths are treated as the base/minimum and `computeEffective
   * Widths` distributes the surplus to flex columns instead.
   */
  private expandColumns(columns: ColumnDef[], tableWidth: number): ColumnDef[] {
    const hasFlex = columns.some((c) => (c.flex ?? 0) > 0);
    if (hasFlex) return columns;
    const scrollBarWidth = 4;
    const usableWidth = tableWidth - scrollBarWidth;
    const totalDefined = columns.reduce((sum, c) => sum + c.width, 0);
    if (totalDefined === 0 || totalDefined === usableWidth) return columns;
    const scale = usableWidth / totalDefined;
    return columns.map((c) => ({ ...c, width: Math.floor(c.width * scale) }));
  }

  /**
   * Compute effective per-column widths for the current table outer width.
   *
   * Columns with `flex > 0` absorb any surplus (outer width minus sum of
   * base widths) proportionally to their flex value. Columns with no flex
   * keep their configured `width` exactly. The returned array is the same
   * length and order as `this.columns`.
   *
   * If outer width is at or below the sum of base widths, every column is
   * returned at its base width — flex never shrinks below `width`.
   */
  private computeEffectiveWidths(): number[] {
    const widths = this.columns.map((c) => c.width);
    const totalBase = widths.reduce((sum, w) => sum + w, 0);
    let surplus = this.tableConfig.width - totalBase;
    if (surplus <= 0) return widths;

    let remainingFlex = this.columns.reduce((sum, c) => sum + (c.flex ?? 0), 0);
    if (remainingFlex <= 0) return widths;

    // Walk the columns once. Each flex column takes a floor()'d share of the
    // remaining surplus, and the last flex column absorbs whatever is left
    // so the total matches the outer width exactly (no pixel-rounding gap).
    for (let i = 0; i < this.columns.length; i++) {
      const flex = this.columns[i].flex ?? 0;
      if (flex <= 0) continue;
      const share = Math.floor((surplus * flex) / remainingFlex);
      widths[i] += share;
      surplus -= share;
      remainingFlex -= flex;
    }
    return widths;
  }

  /**
   * Attach a wheel listener directly to the game canvas element.
   * This bypasses all Phaser scene-stacking and Container-nesting input
   * issues, ensuring that DataTables inside TabGroup tabs (or any other
   * nested Container hierarchy) reliably receive scroll-wheel events
   * even when a HUD scene is rendered on top.
   */
  private setupCanvasWheelListener(): void {
    const canvas = this.scene.game.canvas;
    this.canvasWheelHandler = (e: WheelEvent) => {
      if (this.destroyed || !this.isVisibleInWorld()) return;
      if (this.maxScroll <= 0) return;

      const rect = canvas.getBoundingClientRect();
      const sx = this.scene.scale.width / rect.width;
      const sy = this.scene.scale.height / rect.height;
      const gameX = (e.clientX - rect.left) * sx;
      const gameY = (e.clientY - rect.top) * sy;

      const matrix = this.getWorldTransformMatrix();
      if (
        gameX >= matrix.tx &&
        gameX <= matrix.tx + this.tableConfig.width &&
        gameY >= matrix.ty &&
        gameY <= matrix.ty + this.tableConfig.height
      ) {
        this.focusManager?.setFocus(this);
        this.handleWheel(e.deltaY);
      }
    };
    canvas.addEventListener("wheel", this.canvasWheelHandler);
  }

  /** Scroll handler shared by keyboard navigation and canvas wheel */
  private handleWheel(dz: number): void {
    if (this.contentSized) return;
    this.scrollY = Phaser.Math.Clamp(
      this.scrollY + dz * 0.5,
      0,
      this.maxScroll,
    );
    this.bodyContainer.y = this.headerHeight - this.scrollY;
    this.updateScrollIndicator();
    this.clipRowsToViewport();
  }

  /**
   * Manually hide rows that fall outside the visible viewport based on
   * scrollY. This is belt-and-suspenders for the WebGL filter mask: even
   * if the mask transform goes stale or fails to clip Container descendants
   * after a scroll, hidden rows render nothing at all. The result is that
   * scrolled-off rows can never bleed past the table frame, regardless of
   * mask state.
   *
   * Partial-overlap rows (rows peeking above/below the viewport edges) are
   * left fully visible; the filter mask handles edge clipping. We avoid
   * resizing/cropping their backgrounds because that would interfere with
   * row geometry stored in this.rowEntries and create reentrancy bugs
   * across repeated scroll frames — but their *hit area* is clipped to the
   * visible slice so a finger tap just below the frame lands on whatever is
   * underneath instead of a hidden half-row.
   */
  private clipRowsToViewport(): void {
    if (this.contentSized) return;
    const viewportH = this.tableConfig.height - this.headerHeight;
    const viewTop = this.scrollY;
    const viewBottom = this.scrollY + viewportH;

    for (const entry of this.rowEntries) {
      const rowTop = entry.top;
      const rowBottom = entry.top + entry.height;
      const offscreen = rowBottom <= viewTop || rowTop >= viewBottom;

      const visible = !offscreen;
      entry.bg.setVisible(visible);
      for (const child of entry.children) {
        (
          child as unknown as { setVisible?: (v: boolean) => void }
        ).setVisible?.(visible);
      }
      if (this.isRowHitAreaReady(entry)) {
        this.clipRowHitArea(entry, viewTop, viewBottom);
      }
    }
  }

  /**
   * Restrict a row's interactive rectangle to the part of it that is actually
   * inside the table viewport. Rows peeking past the frame keep their full
   * art (the mask clips it), but their hit area shrinks so it can never
   * intersect controls drawn below/above the table.
   *
   * `hitTop`/`hitBottom` are in row-local coordinates (0 at the row's top).
   */
  private clipRowHitArea(
    entry: { bg: Phaser.GameObjects.Rectangle; top: number; height: number },
    viewTop: number,
    viewBottom: number,
  ): void {
    const hitArea = entry.bg.input?.hitArea as
      | Phaser.Geom.Rectangle
      | undefined;
    if (!hitArea) return;
    const localTop = Math.max(0, viewTop - entry.top);
    const localBottom = Math.min(entry.height, viewBottom - entry.top);
    const visibleH = Math.max(0, localBottom - localTop);
    if (visibleH <= 0) {
      entry.bg.disableInteractive();
      return;
    }
    // A row that scrolled off was disabled; bring it back.
    if (entry.bg.input && !entry.bg.input.enabled) entry.bg.setInteractive();
    // Keep the hit area a Rectangle matching the visible slice of the row.
    hitArea.setTo(0, localTop, this.tableConfig.width, visibleH);
  }

  /** True when a row's bg exists and is still interactive. */
  private isRowHitAreaReady(entry: {
    bg: Phaser.GameObjects.Rectangle;
  }): boolean {
    return !!entry.bg?.input?.hitArea;
  }

  private renderHeader(): void {
    const theme = getTheme();
    this.headerContainer.removeAll(true);

    const bg = this.scene.add
      .rectangle(
        0,
        0,
        this.tableConfig.width,
        this.headerHeight,
        theme.colors.headerBg,
      )
      .setOrigin(0, 0);
    this.headerContainer.add(bg);

    // Accent-colored bottom border line under header
    const headerBorderLine = this.scene.add
      .rectangle(
        0,
        this.headerHeight - 1,
        this.tableConfig.width,
        1,
        theme.colors.accent,
      )
      .setOrigin(0, 0)
      .setAlpha(0.6);
    this.headerContainer.add(headerBorderLine);

    const effectiveWidths = this.computeEffectiveWidths();
    let x = 0;
    for (let ci = 0; ci < this.columns.length; ci++) {
      const col = this.columns[ci];
      const colWidth = effectiveWidths[ci];
      let textX = x + 8;

      // Optional header icon (left of label text)
      if (col.headerIcon && this.scene.textures.exists(col.headerIcon)) {
        const iconSize = this.headerHeight - 16;
        const icon = this.scene.add
          .image(x + 8 + iconSize / 2, this.headerHeight / 2, col.headerIcon)
          .setDisplaySize(iconSize, iconSize)
          .setTint(col.headerIconTint ?? theme.colors.accent);
        this.headerContainer.add(icon);
        textX = x + 8 + iconSize + 4;
      }

      const text = this.scene.add.text(textX, 8, col.label, {
        fontSize: `${theme.fonts.caption.size}px`,
        fontFamily: theme.fonts.caption.family,
        color: colorToString(theme.colors.accent),
      });

      if (col.sortable) {
        const hitArea = this.scene.add
          .rectangle(x, 0, colWidth, this.headerHeight, 0x000000, 0)
          .setOrigin(0, 0)
          .setInteractive(
            new Phaser.Geom.Rectangle(0, 0, colWidth, this.headerHeight),
            Phaser.Geom.Rectangle.Contains,
          );
        hitArea.setData("consumesWheel", true);
        if (hitArea.input) {
          hitArea.input.cursor = "pointer";
        }
        hitArea.on("pointerdown", () => {
          this.focusManager?.setFocus(this);
          hitArea.setAlpha(0.75);
        });
        hitArea.on("pointerup", () => {
          hitArea.setAlpha(1);
          playUiSfx("ui_tab_switch");
          if (this.sortKey === col.key) {
            this.sortAsc = !this.sortAsc;
          } else {
            this.sortKey = col.key;
            this.sortAsc = true;
          }
          this.renderBody();
        });
        hitArea.on("pointerout", () => {
          hitArea.setAlpha(1);
        });
        hitArea.on("pointerupoutside", () => {
          hitArea.setAlpha(1);
        });
        this.headerContainer.add(hitArea);
      }

      this.headerContainer.add(text);
      x += colWidth;
    }
  }

  setRows(rows: Record<string, unknown>[]): void {
    this.hideRowTooltip();
    this.rows = [...rows];
    this.scrollY = 0;
    // Capture before renderBody() — renderBody sets selectedRowIndex to 0 when
    // autoFocus is true, so checking it afterwards would always be false.
    const wasUnselected = this.selectedRowIndex < 0;
    if (this.rows.length === 0) {
      this.selectedRowIndex = -1;
    } else if (this.selectedRowIndex >= this.rows.length) {
      this.selectedRowIndex = this.rows.length - 1;
    }
    this.selectedRowIndicator = null;
    this.renderBody();

    // Fire onRowSelect for the auto-selected first row so detail panels update.
    if (
      this.tableConfig.autoFocus &&
      wasUnselected &&
      this.rows.length > 0 &&
      this.selectedRowIndex === 0
    ) {
      const firstRow = this.renderedRows[0];
      if (firstRow) {
        this.tableConfig.onRowSelect?.(0, firstRow);
      }
    }

    if (!this.contentSized) {
      // Force the clipping mask back to the current world position. setRows
      // is typically called from a filter change or tab switch, both of
      // which can leave the mask one frame stale (it's normally only
      // resync'd on preupdate). The visible symptom: rows render correctly
      // inside body space, but appear cropped to nothing because the mask
      // rectangle is still aligned to the previous tab's transform.
      this.syncMaskPosition();
      this.clipRowsToViewport();
    } else {
      // ScrollFrame listens for this and recomputes its scroll bounds.
      this.emit("contentResize", { height: this._contentHeight });
      // Rows are built with their hit area enabled; immediately clip them to
      // the viewport so rows below the frame can't intercept pointer input
      // until the next scroll event arrives.
      this.setViewportScrollY(this.viewportScrollY);
    }
  }

  private renderBody(): void {
    const theme = getTheme();
    this.hideRowTooltip();
    this.bodyContainer.removeAll(true);
    this.bodyContainer.y = this.headerHeight;
    this.selectedRowIndicator = null;
    this.rowEntries = [];

    const sortedRows = [...this.rows];
    if (this.sortKey) {
      const key = this.sortKey;
      const dir = this.sortAsc ? 1 : -1;
      sortedRows.sort((a, b) => {
        const aVal = a[key];
        const bVal = b[key];
        if (aVal == null && bVal == null) return 0;
        if (aVal == null) return -1 * dir;
        if (bVal == null) return 1 * dir;
        const aNum = typeof aVal === "number" ? aVal : String(aVal);
        const bNum = typeof bVal === "number" ? bVal : String(bVal);
        if (aNum < bNum) return -1 * dir;
        if (aNum > bNum) return 1 * dir;
        return 0;
      });
    }

    this.renderedRows = sortedRows;

    if (sortedRows.length === 0) {
      const emptyText =
        this.tableConfig.emptyStateText ?? "No entries available";
      const hintText = this.tableConfig.emptyStateHint;

      const label = this.scene.add
        .text(this.tableConfig.width / 2, 44, emptyText, {
          fontSize: `${theme.fonts.body.size}px`,
          fontFamily: theme.fonts.body.family,
          color: colorToString(theme.colors.textDim),
          align: "center",
        })
        .setOrigin(0.5, 0);
      this.bodyContainer.add(label);

      if (hintText) {
        const hint = this.scene.add
          .text(this.tableConfig.width / 2, 70, hintText, {
            fontSize: `${theme.fonts.caption.size}px`,
            fontFamily: theme.fonts.caption.family,
            color: colorToString(theme.colors.textDim),
            align: "center",
          })
          .setOrigin(0.5, 0)
          .setAlpha(0.9);
        this.bodyContainer.add(hint);
      }

      this.maxScroll = 0;
      this._contentHeight = this.headerHeight + 96;
      return;
    }

    if (this.selectedRowIndex < 0 && this.tableConfig.autoFocus) {
      this.selectedRowIndex = 0;
    }

    let yCursor = 0;
    const effectiveWidths = this.computeEffectiveWidths();
    // Row art grows on phone layouts for finger-sized targets; keep cell
    // content vertically centred within that taller row.
    const rowHeightNow = this.rowHeight;
    this.renderedRowHeight = rowHeightNow;
    const cellTop = Math.max(8, (rowHeightNow - theme.fonts.body.size) / 2);

    sortedRows.forEach((row, i) => {
      const rowTop = yCursor;
      const bgColor = i % 2 === 0 ? theme.colors.rowEven : theme.colors.rowOdd;

      // Build texts (and optional cell icons) first so we can measure wrapped height.
      const rowTexts: Phaser.GameObjects.Text[] = [];
      const rowIcons: Phaser.GameObjects.Image[] = [];
      let maxTextHeight = theme.fonts.body.size;

      let x = 0;
      for (let ci = 0; ci < this.columns.length; ci++) {
        const col = this.columns[ci];
        const colWidth = effectiveWidths[ci];
        const raw = row[col.key];
        const display = col.format ? col.format(raw) : String(raw ?? "");
        const color = col.colorFn ? col.colorFn(raw) : theme.colors.text;

        let cellTextX = x + 8;
        const iconSize = theme.fonts.body.size;

        // Cell icon (left of text in the cell)
        if (col.iconFn) {
          const iconKey = col.iconFn(raw, row);
          if (iconKey && this.scene.textures.exists(iconKey)) {
            const icon = this.scene.add
              .image(
                x + 8 + iconSize / 2,
                rowTop + cellTop + iconSize / 2,
                iconKey,
              )
              .setDisplaySize(iconSize, iconSize)
              .setTint(
                (col.iconTintFn ? col.iconTintFn(raw, row) : null) ??
                  color ??
                  theme.colors.text,
              );
            rowIcons.push(icon);
            cellTextX = x + 8 + iconSize + 4;
          }
        }

        const text = this.scene.add.text(cellTextX, rowTop + cellTop, display, {
          fontSize: `${theme.fonts.body.size}px`,
          fontFamily: theme.fonts.body.family,
          color: colorToString(color ?? theme.colors.text),
          wordWrap: { width: colWidth - 16 - (cellTextX - (x + 8)) },
          maxLines: 1,
        });

        if (col.align === "right") {
          text.setOrigin(1, 0).setX(x + colWidth - 8);
        } else if (col.align === "center") {
          text.setOrigin(0.5, 0).setX(x + colWidth / 2);
        }

        // Crop text to column bounds to prevent overflow into adjacent columns
        const textLeft =
          col.align === "right"
            ? x + colWidth - 8 - text.width
            : col.align === "center"
              ? x + colWidth / 2 - text.width / 2
              : cellTextX;
        const colRight = x + colWidth;
        const overflow = textLeft + text.width - colRight;
        if (overflow > 0) {
          text.setCrop(0, 0, text.width - overflow, text.height);
        }

        maxTextHeight = Math.max(maxTextHeight, text.height);
        rowTexts.push(text);
        x += colWidth;
      }

      const rowHeightPx = Math.max(rowHeightNow, maxTextHeight + 14);
      const rowAlpha = this.tableConfig.rowAlphaFn?.(row) ?? 0.95;

      const rowBg = this.scene.add
        .rectangle(0, rowTop, this.tableConfig.width, rowHeightPx, bgColor)
        .setOrigin(0, 0)
        .setAlpha(rowAlpha)
        .setInteractive(
          new Phaser.Geom.Rectangle(0, 0, this.tableConfig.width, rowHeightPx),
          Phaser.Geom.Rectangle.Contains,
        );
      rowBg.setData("rowIndex", i);
      rowBg.setData("consumesWheel", true);
      if (rowBg.input) {
        rowBg.input.cursor = "pointer";
      }

      // Attach inline tooltip for rows that have one (resolved before event handlers
      // so the single pointerover/pointerout pair can handle both hover color and tooltip)
      const tooltipText = this.tableConfig.rowTooltipFn?.(row) ?? null;

      rowBg.on("pointerover", (pointer: Phaser.Input.Pointer) => {
        rowBg.setFillStyle(theme.colors.rowHover);
        if (tooltipText) {
          this.rowTooltipTimer = this.scene.time.delayedCall(400, () => {
            this.showRowTooltip(tooltipText, pointer.x, pointer.y);
          });
        }
      });
      rowBg.on("pointerout", () => {
        rowBg.setAlpha(rowAlpha);
        rowBg.setFillStyle(bgColor);
        this.hideRowTooltip();
      });
      rowBg.on("pointerdown", () => {
        this.focusManager?.setFocus(this);
        rowBg.setAlpha(rowAlpha * 0.75);
      });
      rowBg.on("pointerup", () => {
        rowBg.setAlpha(rowAlpha);
        playUiSfx("ui_row_select");
        this.selectRow(i, rowTop, rowHeightPx, true);
      });
      rowBg.on("pointerupoutside", () => {
        rowBg.setAlpha(rowAlpha);
      });

      if (tooltipText) {
        rowBg.on("pointermove", (pointer: Phaser.Input.Pointer) => {
          if (this.rowTooltipContainer?.visible) {
            const { width, height } = this.scene.scale;
            const tw = this.rowTooltipBorder?.width ?? 0;
            const th = this.rowTooltipBorder?.height ?? 0;
            const cx =
              pointer.x + 14 + tw > width ? pointer.x - tw - 4 : pointer.x + 14;
            const cy =
              pointer.y + 14 + th > height
                ? pointer.y - th - 4
                : pointer.y + 14;
            this.rowTooltipContainer.setPosition(cx, cy);
          }
        });
      }

      this.bodyContainer.add(rowBg);

      const childList: Phaser.GameObjects.GameObject[] = [];
      for (const icon of rowIcons) {
        icon.setAlpha(rowAlpha);
        this.bodyContainer.add(icon);
        childList.push(icon);
      }
      for (const text of rowTexts) {
        text.setAlpha(rowAlpha);
        this.bodyContainer.add(text);
        childList.push(text);
      }

      this.rowEntries.push({
        top: rowTop,
        height: rowHeightPx,
        bg: rowBg,
        children: childList,
        viewportActive: true,
      });

      yCursor += rowHeightPx;
    });

    if (this.selectedRowIndex >= 0) {
      this.restoreSelectedRowIndicator();
    }

    this.maxScroll = Math.max(
      0,
      yCursor - (this.tableConfig.height - this.headerHeight),
    );
    this._contentHeight = this.headerHeight + yCursor;
    this.updateScrollIndicator();
    this.clipRowsToViewport();
  }

  /**
   * Resize the table chrome to a new width/height.
   *
   * Width: updates the header background and divider line to the new width
   *        and re-renders header + rows so any flex columns absorb the new
   *        surplus. Columns with no `flex` keep their pixel width.
   *
   * Height: the visible viewport. With `contentSized: true` the table's own
   *         height stays row-driven and this is the surrounding frame's
   *         height, used to clip row hit areas.
   */
  public setSize(width: number, height: number): this {
    super.setSize(width, height);
    const widthChanged = this.tableConfig.width !== width;
    this.tableConfig.width = width;
    this.tableConfig.height = height;
    this.redrawChrome();
    // Re-render rows so flex columns pick up the new widths, and so rows
    // switch between desktop and finger-sized heights when the layout
    // changes (a 987x720 -> 750x342 switch can keep the same table width, so
    // checking width alone is not enough). Header alone is not enough —
    // column borders shift, right-aligned cells need to reposition, and the
    // row background spans the table width.
    const rowHeightChanged =
      this.rows.length > 0 && this.renderedRowHeight !== this.rowHeight;
    if ((widthChanged || rowHeightChanged) && this.rows.length > 0) {
      this.renderBody();
      if (this.contentSized) {
        this.emit("contentResize", { height: this._contentHeight });
      }
    }
    if (this.contentSized && this.rows.length > 0) {
      // Row heights change with the layout, so the set of rows inside the
      // viewport changes too. Re-clip their hit areas now.
      this.setViewportScrollY(this.viewportScrollY);
    } else if (!this.contentSized) {
      this.refreshViewport();
    }
    return this;
  }

  /** Re-fit the standalone mask, scroll bounds and rows to a new size. */
  private refreshViewport(): void {
    const { width, height } = this.tableConfig;
    const viewportH = height - this.headerHeight;
    this.maskShape?.clear();
    this.maskShape?.fillStyle(0xffffff);
    this.maskShape?.fillRect(0, this.headerHeight, width, viewportH);
    this.scrollTrack?.setX(width - 4).setSize(4, viewportH);
    this.scrollThumb?.setX(width - 4);
    this.maxScroll = Math.max(
      0,
      this._contentHeight - this.headerHeight - viewportH,
    );
    this.scrollY = Math.min(this.scrollY, this.maxScroll);
    this.bodyContainer.y = this.headerHeight - this.scrollY;
    this.updateScrollIndicator();
    this.clipRowsToViewport();
  }

  /** Mutate existing chrome objects in place (no scene.add.* calls). */
  private redrawChrome(): void {
    // renderHeader rebuilds headerContainer from tableConfig.width — it only
    // uses scene.add.* calls, but headerContainer.removeAll(true) destroys
    // the old objects first, so child count stays constant.
    this.renderHeader();
  }

  /** Natural height of the rendered table (header + all rows). */
  get contentHeight(): number {
    return this._contentHeight;
  }

  /** Height of the fixed column-header strip (px). */
  get contentHeaderHeight(): number {
    return this.headerHeight;
  }

  /** Number of rows currently rendered into the body. */
  get renderedRowCount(): number {
    return this.rowEntries.length;
  }

  /**
   * Compute the 1-based range of data rows currently inside the body
   * viewport at scroll offset `scrollY`, using the real rendered row tops and
   * heights (the same boundary rules as `setViewportScrollY`). Returns
   * `{ first, last }` or null when no row is visible.
   */
  getVisibleRowRange(
    scrollY: number,
    viewportBodyHeight: number,
  ): { first: number; last: number } | null {
    let first = -1;
    let last = -1;
    for (let i = 0; i < this.rowEntries.length; i++) {
      const entry = this.rowEntries[i];
      if (
        entry.top + entry.height > scrollY &&
        entry.top < scrollY + viewportBodyHeight
      ) {
        if (first === -1) first = i;
        last = i;
      }
    }
    if (first === -1) return null;
    return { first: first + 1, last: last + 1 };
  }

  /**
   * Called by ScrollFrame in contentSized mode. The body scrolls with the
   * frame, but the column header counter-scrolls so it remains pinned to the
   * top of the viewport.
   */
  private viewportScrollY = 0;

  setViewportScrollY(scrollY: number): void {
    if (!this.contentSized) return;
    this.viewportScrollY = scrollY;
    this.headerContainer.setY(scrollY);

    // Enable/disable each row's interactive hit area depending on whether it
    // falls inside the visible body region [scrollY, scrollY + viewportBodyH].
    // Rows outside the viewport move in world-space (the whole DataTable
    // shifts as ScrollFrame scrolls) and their invisible rectangles would
    // otherwise block pointer events on UI elements above or below the frame.
    // Partially visible rows get a *clipped* hit area (the slice inside the
    // frame) so their hit rect can never poke past the frame either.
    const viewportBodyH = this.tableConfig.height - this.headerHeight;
    for (const entry of this.rowEntries) {
      const inViewport =
        entry.top + entry.height > scrollY &&
        entry.top < scrollY + viewportBodyH;
      if (inViewport && !entry.viewportActive) {
        entry.bg.setInteractive(
          new Phaser.Geom.Rectangle(0, 0, this.tableConfig.width, entry.height),
          Phaser.Geom.Rectangle.Contains,
        );
        entry.viewportActive = true;
      } else if (!inViewport && entry.viewportActive) {
        entry.bg.disableInteractive();
        entry.viewportActive = false;
      }
      if (entry.viewportActive) {
        // Clip the hit rect to the visible slice [scrollY, scrollY+viewportBodyH].
        const localTop = Math.max(0, scrollY - entry.top);
        const localBottom = Math.min(
          entry.height,
          scrollY + viewportBodyH - entry.top,
        );
        const visibleH = Math.max(0, localBottom - localTop);
        const hitArea = entry.bg.input?.hitArea as
          | Phaser.Geom.Rectangle
          | undefined;
        if (hitArea) {
          hitArea.setTo(0, localTop, this.tableConfig.width, visibleH);
        }
      }
    }
  }

  private selectRow(
    rowIndex: number,
    rowY: number,
    rowHeight: number,
    notifySelection = false,
  ): void {
    const theme = getTheme();

    // Remove previous indicator
    if (this.selectedRowIndicator) {
      this.selectedRowIndicator.destroy();
      this.selectedRowIndicator = null;
    }

    this.selectedRowIndex = rowIndex;

    // Draw a 3px wide accent-colored rectangle on the left edge of the selected row
    this.selectedRowIndicator = this.scene.add
      .rectangle(0, rowY, 3, rowHeight, theme.colors.accent)
      .setOrigin(0, 0)
      .setAlpha(0.8);
    this.bodyContainer.add(this.selectedRowIndicator);

    if (notifySelection) {
      const rowData = this.renderedRows[rowIndex];
      if (rowData) {
        this.tableConfig.onRowSelect?.(rowIndex, rowData);
      }
    }
  }

  private restoreSelectedRowIndicator(): void {
    if (this.selectedRowIndex < 0) return;

    const rowObjects = this.bodyContainer.list.filter(
      (object): object is Phaser.GameObjects.Rectangle =>
        object instanceof Phaser.GameObjects.Rectangle &&
        object.width === this.tableConfig.width,
    );

    const rowBg = rowObjects[this.selectedRowIndex];
    if (!rowBg) return;
    this.selectRow(this.selectedRowIndex, rowBg.y, rowBg.height, false);
  }

  private moveSelection(delta: number): void {
    if (this.renderedRows.length === 0) return;

    const nextIndex = Phaser.Math.Clamp(
      this.selectedRowIndex < 0 ? 0 : this.selectedRowIndex + delta,
      0,
      this.renderedRows.length - 1,
    );

    const rowObjects = this.bodyContainer.list.filter(
      (object): object is Phaser.GameObjects.Rectangle =>
        object instanceof Phaser.GameObjects.Rectangle &&
        object.width === this.tableConfig.width,
    );
    const rowBg = rowObjects[nextIndex];
    if (!rowBg) return;

    this.selectRow(nextIndex, rowBg.y, rowBg.height, true);
    this.ensureRowVisible(nextIndex, rowBg.height);
  }

  private ensureRowVisible(rowIndex: number, rowHeight: number): void {
    const rowTop = this.getRowTop(rowIndex);
    if (this.contentSized) {
      // ScrollFrame owns the viewport. Translate the row range into table-
      // local coords (offset by header) and let the listener decide whether
      // to scroll.
      this.emit("scrollIntoView", {
        top: this.headerHeight + rowTop,
        height: rowHeight,
      });
      return;
    }
    const rowBottom = rowTop + rowHeight;
    const visibleTop = this.scrollY;
    const visibleBottom =
      this.scrollY + (this.tableConfig.height - this.headerHeight);

    if (rowTop < visibleTop) {
      this.scrollY = rowTop;
    } else if (rowBottom > visibleBottom) {
      this.scrollY = rowBottom - (this.tableConfig.height - this.headerHeight);
    }

    this.scrollY = Phaser.Math.Clamp(this.scrollY, 0, this.maxScroll);
    this.bodyContainer.y = this.headerHeight - this.scrollY;
    this.updateScrollIndicator();
    this.clipRowsToViewport();
  }

  private getRowTop(rowIndex: number): number {
    let rowCursor = 0;
    let currentIndex = 0;

    for (const object of this.bodyContainer.list) {
      if (
        object instanceof Phaser.GameObjects.Rectangle &&
        object.width === this.tableConfig.width
      ) {
        if (currentIndex === rowIndex) {
          return rowCursor;
        }
        rowCursor += object.height;
        currentIndex += 1;
      }
    }

    return 0;
  }

  focus(): void {
    if (!this.keyboardNavigationEnabled) return;
    this.hasKeyboardFocus = true;
    this.focusRing?.setVisible(true);
  }
  blur(): void {
    this.focusRing?.setVisible(false);
    this.hasKeyboardFocus = false;
  }
  isFocusable(): boolean {
    return (
      this.keyboardNavigationEnabled &&
      this.visible &&
      !this.destroyed &&
      this.active !== false &&
      this.isVisibleInWorld()
    );
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (!FocusManager.isKeyAllowed(this)) return;
    if (
      !this.hasKeyboardFocus ||
      !this.visible ||
      this.renderedRows.length === 0
    ) {
      if (this.hasKeyboardFocus && event.code === "Escape") {
        this.tableConfig.onCancel?.();
      }
      return;
    }

    switch (event.code) {
      case "ArrowUp":
      case "KeyW":
        this.moveSelection(-1);
        event.preventDefault();
        break;
      case "ArrowDown":
      case "KeyS":
        this.moveSelection(1);
        event.preventDefault();
        break;
      case "Enter":
      case "Space": {
        const rowIndex = this.selectedRowIndex < 0 ? 0 : this.selectedRowIndex;
        const rowData = this.renderedRows[rowIndex];
        if (rowData) {
          this.selectRow(
            rowIndex,
            this.getRowTop(rowIndex),
            this.getRowHeight(rowIndex),
            true,
          );
          this.tableConfig.onRowActivate?.(rowIndex, rowData);
        }
        event.preventDefault();
        break;
      }
      case "Escape":
        this.tableConfig.onCancel?.();
        event.preventDefault();
        break;
      case "PageUp":
        this.scrollPage(-1);
        event.preventDefault();
        break;
      case "PageDown":
        this.scrollPage(1);
        event.preventDefault();
        break;
    }
  }

  /**
   * Height of a rendered row's interactive rectangle, in game pixels.
   * Returns 0 when that row is not rendered — callers must not mistake the
   * nominal minimum for a real row (an empty active-routes table has no rows).
   */
  getRowHeight(rowIndex: number): number {
    for (const object of this.bodyContainer.list) {
      if (
        object instanceof Phaser.GameObjects.Rectangle &&
        object.getData("rowIndex") === rowIndex
      ) {
        return object.height;
      }
    }
    return 0;
  }

  /** Orientation-independent row height used for the next render. */
  get rowHeightPx(): number {
    return this.rowHeight;
  }

  getSelectedRowIndex(): number {
    return this.selectedRowIndex;
  }

  /** Screen-space bounds of the first data row (for tutorial highlights). */
  getFirstRowBounds(): { x: number; y: number; w: number; h: number } | null {
    if (this.rows.length === 0) return null;
    const rowBg =
      (this.bodyContainer.list.find(
        (object: Phaser.GameObjects.GameObject) =>
          object instanceof Phaser.GameObjects.Rectangle &&
          object.getData("rowIndex") === 0,
      ) as Phaser.GameObjects.Rectangle | undefined) ??
      (this.bodyContainer.list.find(
        (
          object: Phaser.GameObjects.GameObject,
        ): object is Phaser.GameObjects.Rectangle =>
          object instanceof Phaser.GameObjects.Rectangle &&
          object.width === this.tableConfig.width,
      ) as Phaser.GameObjects.Rectangle | undefined);
    if (!rowBg) return null;
    const b = rowBg.getBounds();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }

  /** Test/tutorial helper: select a row as if the player had clicked it. */
  selectRowByIndex(index: number): boolean {
    const rowBgs = this.bodyContainer.list.filter(
      (
        object: Phaser.GameObjects.GameObject,
      ): object is Phaser.GameObjects.Rectangle =>
        object instanceof Phaser.GameObjects.Rectangle &&
        object.width === this.tableConfig.width,
    );
    const rowBg = rowBgs[index];
    if (!rowBg) return false;
    this.selectRow(index, rowBg.y, rowBg.height, true);
    this.ensureRowVisible(index, rowBg.height);
    return true;
  }

  getSelectedRow(): Record<string, unknown> | null {
    if (
      this.selectedRowIndex < 0 ||
      this.selectedRowIndex >= this.renderedRows.length
    ) {
      return null;
    }
    return this.renderedRows[this.selectedRowIndex] ?? null;
  }

  /**
   * Override the empty-state copy at runtime. Lets callers swap a generic
   * "no data yet" hint for a context-aware one (e.g. "Try a different filter"
   * vs "Generate a galaxy first") without rebuilding the table.
   */
  setEmptyState(text?: string, hint?: string): void {
    if (text !== undefined) this.tableConfig.emptyStateText = text;
    if (hint !== undefined) this.tableConfig.emptyStateHint = hint;
    this.setRows(this.rows);
  }

  /** Scroll by one visible page height in the given direction (-1 up, +1 down). */
  private scrollPage(direction: number): void {
    const pageSize = this.tableConfig.height - this.headerHeight;
    this.handleWheel(direction * pageSize * 2); // ×2 because handleWheel applies 0.5 factor
  }

  private updateScrollIndicator(): void {
    if (!this.scrollTrack || !this.scrollThumb) return;
    if (this.maxScroll <= 0) {
      this.scrollTrack.setAlpha(0);
      this.scrollThumb.setAlpha(0);
      return;
    }

    this.scrollTrack.setAlpha(0.3);

    const trackHeight = this.tableConfig.height - this.headerHeight;
    const thumbHeight = Math.max(
      20,
      (trackHeight / (trackHeight + this.maxScroll)) * trackHeight,
    );
    const thumbY =
      this.headerHeight +
      (this.scrollY / this.maxScroll) * (trackHeight - thumbHeight);

    this.scrollThumb.setDisplaySize(4, thumbHeight);
    this.scrollThumb.setY(thumbY);
    this.scrollThumb.setAlpha(0.6);
  }

  private syncMaskPosition(): void {
    if (this.destroyed || !this.maskShape) return;
    const matrix = this.getWorldTransformMatrix();
    this.maskShape.setPosition(matrix.tx, matrix.ty);
  }

  private ensureRowTooltip(): void {
    if (this.rowTooltipContainer) return;
    const theme = getTheme();
    const bw = 1;
    const maxW = 300;
    this.rowTooltipBorder = this.scene.add
      .rectangle(0, 0, maxW, 30, theme.colors.panelBorder)
      .setOrigin(0, 0);
    this.rowTooltipBg = this.scene.add
      .rectangle(bw, bw, maxW - bw * 2, 30 - bw * 2, theme.colors.panelBg)
      .setOrigin(0, 0);
    this.rowTooltipLabel = this.scene.add
      .text(theme.spacing.sm, theme.spacing.xs, "", {
        fontSize: `${theme.fonts.caption.size}px`,
        fontFamily: theme.fonts.caption.family,
        color: colorToString(theme.colors.text),
        wordWrap: { width: maxW - theme.spacing.sm * 2 },
      })
      .setOrigin(0, 0);
    this.rowTooltipContainer = this.scene.add.container(0, 0, [
      this.rowTooltipBorder,
      this.rowTooltipBg,
      this.rowTooltipLabel,
    ]);
    this.rowTooltipContainer.setDepth(2000).setVisible(false);
  }

  private showRowTooltip(text: string, x: number, y: number): void {
    this.ensureRowTooltip();
    const theme = getTheme();
    const bw = 1;
    this.rowTooltipLabel!.setText(text);
    const tw = this.rowTooltipLabel!.width + theme.spacing.sm * 2;
    const th = this.rowTooltipLabel!.height + theme.spacing.xs * 2;
    this.rowTooltipBorder!.setSize(tw, th);
    this.rowTooltipBg!.setSize(tw - bw * 2, th - bw * 2);
    const { width, height } = this.scene.scale;
    const cx = x + 14 + tw > width ? x - tw - 4 : x + 14;
    const cy = y + 14 + th > height ? y - th - 4 : y + 14;
    this.rowTooltipContainer!.setPosition(cx, cy).setVisible(true);
  }

  private hideRowTooltip(): void {
    this.rowTooltipTimer?.destroy();
    this.rowTooltipTimer = null;
    this.rowTooltipContainer?.setVisible(false);
  }

  destroy(fromScene?: boolean): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.focusManager?.unregister(this);
    this.focusManager = null;
    this.scene.events.off("preupdate", this.syncMaskPosition, this);
    if (this.canvasWheelHandler) {
      this.scene.game.canvas.removeEventListener(
        "wheel",
        this.canvasWheelHandler,
      );
      this.canvasWheelHandler = null;
    }
    if (this.keyboardNavigationEnabled) {
      this.scene.input.keyboard?.off("keydown", this.handleKeyDown, this);
    }
    this.rowTooltipTimer?.destroy();
    this.rowTooltipContainer?.destroy();
    this.maskShape?.destroy();
    super.destroy(fromScene);
  }
}
