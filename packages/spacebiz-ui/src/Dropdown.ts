import * as Phaser from "phaser";
import { getTheme, colorToString } from "./Theme.ts";
import { playUiSfx } from "./UiSound.ts";
import {
  FocusManager,
  createFocusRing,
  type Focusable,
} from "./foundation/FocusManager.ts";
import { isTouchLayout, touchSize } from "./TouchTarget.ts";
import { onLayoutChange } from "./layout/layoutChange.ts";

export interface DropdownOption {
  label: string;
  value: string;
}

export interface DropdownConfig {
  x: number;
  y: number;
  width: number;
  height?: number;
  options: DropdownOption[];
  defaultIndex?: number;
  onChange?: (value: string, index: number) => void;
  /** Font size override (default: theme body size) */
  fontSize?: number;
  /** Max rows visible before scrolling (default: 8) */
  maxVisible?: number;
  /**
   * Vertical band (game px) the open menu must stay inside on phone layouts,
   * e.g. the area not covered by a HUD. Defaults to the whole canvas.
   */
  menuBounds?: () => { top: number; bottom: number };
}

export class Dropdown
  extends Phaser.GameObjects.Container
  implements Focusable
{
  private bg: Phaser.GameObjects.Rectangle;
  private label: Phaser.GameObjects.Text;
  private arrow: Phaser.GameObjects.Text;
  private border: Phaser.GameObjects.Rectangle;
  private focusRing: Phaser.GameObjects.Rectangle;
  private options: DropdownOption[];
  private selectedIndex: number;
  private highlightedIndex = -1;
  private dropdownOpen = false;
  private overlayObjects: Phaser.GameObjects.GameObject[] = [];
  /** Keyed by option index, only populated for currently visible rows. */
  private optionBgsMap = new Map<number, Phaser.GameObjects.Rectangle>();
  private onChangeFn?: (value: string, index: number) => void;
  private widthPx: number;
  private heightPx: number;
  private fontSize: number;
  private maxVisible: number;
  /** Index of the first visible option row. */
  private scrollTop = 0;
  private isFocused = false;
  private focusManager: FocusManager | null = null;
  private keyHandler: ((event: KeyboardEvent) => void) | null = null;
  private canvasClickHandler: ((e: MouseEvent) => void) | null = null;
  private wheelHandler: ((e: WheelEvent) => void) | null = null;
  private layoutUnsub: (() => void) | null = null;
  private menuBounds?: () => { top: number; bottom: number };
  /** Where the open menu was last drawn, for the click-away test. */
  private menuRect = { x: 0, y: 0, width: 0, height: 0 };

  constructor(scene: Phaser.Scene, config: DropdownConfig) {
    super(scene, config.x, config.y);
    const theme = getTheme();

    this.options = config.options;
    this.selectedIndex = config.defaultIndex ?? 0;
    this.onChangeFn = config.onChange;
    this.widthPx = config.width;
    this.heightPx = config.height ?? 36;
    this.fontSize = config.fontSize ?? theme.fonts.body.size;
    this.maxVisible = config.maxVisible ?? 8;
    this.menuBounds = config.menuBounds;

    // Background
    this.bg = scene.add
      .rectangle(0, 0, this.widthPx, this.heightPx, theme.colors.buttonBg)
      .setOrigin(0, 0);
    this.add(this.bg);

    // Border
    this.border = scene.add
      .rectangle(0, 0, this.widthPx, this.heightPx)
      .setOrigin(0, 0)
      .setStrokeStyle(1, theme.colors.panelBorder)
      .setFillStyle(0x000000, 0);
    this.add(this.border);

    // Label
    const currentLabel = this.options[this.selectedIndex]?.label ?? "";
    this.label = scene.add
      .text(theme.spacing.sm, Math.floor(this.heightPx / 2), currentLabel, {
        fontSize: `${this.fontSize}px`,
        fontFamily: theme.fonts.body.family,
        color: colorToString(theme.colors.text),
      })
      .setOrigin(0, 0.5);
    this.add(this.label);

    // Arrow indicator
    this.arrow = scene.add
      .text(
        this.widthPx - theme.spacing.sm - 12,
        Math.floor(this.heightPx / 2),
        "\u25BC",
        {
          fontSize: `${Math.max(10, this.fontSize - 4)}px`,
          fontFamily: theme.fonts.body.family,
          color: colorToString(theme.colors.textDim),
        },
      )
      .setOrigin(0, 0.5);
    this.add(this.arrow);

    // Interactive hit area on the whole dropdown. On phone layouts the hit
    // zone extends past the art so the 28px-tall filter is a 44 CSS px tap
    // target. The zone is refreshed on layout changes (see setSize /
    // refreshHitZone) so a dropdown created at desktop size still grows
    // after the canvas switches to the short phone-landscape layout.
    this.setHitArea();
    if (this.bg.input) {
      this.bg.input.cursor = "pointer";
    }
    this.bg.on("pointerover", () => {
      if (!this.dropdownOpen) {
        this.bg.setFillStyle(theme.colors.buttonHover);
      }
    });
    this.bg.on("pointerout", () => {
      if (!this.dropdownOpen) {
        this.bg.setFillStyle(theme.colors.buttonBg);
      }
    });
    this.bg.on("pointerdown", () => {
      if (this.dropdownOpen) {
        this.closeDropdown();
      } else {
        this.openDropdown();
      }
    });

    // Focus ring
    this.focusRing = createFocusRing(scene, this.widthPx, this.heightPx);
    this.add(this.focusRing);

    this.setSize(this.widthPx, this.heightPx);
    scene.add.existing(this);

    // Register with the scene's focus manager and listen for keys.
    this.focusManager = FocusManager.forScene(scene);
    this.focusManager.register(this);
    this.keyHandler = (event: KeyboardEvent) => this.handleKey(event);
    scene.input.keyboard?.on("keydown", this.keyHandler);

    // Cleanup on scene shutdown
    this.scene.events.once("shutdown", () => {
      this.closeDropdown();
    });
    this.layoutUnsub = onLayoutChange(scene, () => this.refreshHitZone());
  }

  /**
   * Apply the interactive hit rectangle. On phone layouts it is padded out to
   * `touchSize` so a 28px-tall filter is still a 44 CSS px tap target; desktop
   * keeps the authored 28px hit zone even though the visual gap is only 4px.
   */
  private setHitArea(): void {
    const hitW = Math.max(this.widthPx, touchSize(1));
    const hitH = Math.max(this.heightPx, touchSize(1));
    const x = -(hitW - this.widthPx) / 2;
    const y = -(hitH - this.heightPx) / 2;
    // setInteractive() keeps an existing hit rectangle, so resize it in place.
    const area = this.bg.input?.hitArea as Phaser.Geom.Rectangle | undefined;
    if (area) {
      area.setTo(x, y, hitW, hitH);
    } else {
      this.bg.setInteractive(
        new Phaser.Geom.Rectangle(x, y, hitW, hitH),
        Phaser.Geom.Rectangle.Contains,
      );
    }
    if (this.bg.input) {
      this.bg.input.cursor = "pointer";
    }
  }

  /** Recompute the hit rectangle for the current layout (phone <-> desktop). */
  refreshHitZone(): void {
    if (!this.bg) return;
    this.setHitArea();
    // An open menu was laid out for the old canvas; reopen to get the new one.
    this.closeDropdown();
  }

  /**
   * Options shown at once. Phones have no wheel, so every option is on screen
   * (in columns if needed); desktop keeps the scrolling window.
   */
  private visibleCapacity(): number {
    return isTouchLayout() ? this.options.length : this.maxVisible;
  }

  /** Where the open menu goes: position, row height and grid shape. */
  private menuGeometry() {
    const world = this.getWorldTransformMatrix();
    const optH = this.optionRowHeight();
    const count = Math.min(this.visibleCapacity(), this.options.length);
    let x = world.tx;
    let y = world.ty + this.heightPx;
    let columns = 1;
    let rows = count;
    if (isTouchLayout() && count > 0) {
      const { top, bottom } = this.menuBounds?.() ?? {
        top: 0,
        bottom: this.scene.scale.height,
      };
      const fit = Math.max(1, Math.floor((bottom - top) / optH));
      columns = Math.ceil(count / fit);
      rows = Math.ceil(count / columns);
      const menuH = rows * optH;
      if (y + menuH > bottom) {
        // Open upward when it fits there, else slide up over the trigger.
        y =
          world.ty - menuH >= top
            ? world.ty - menuH
            : Math.max(top, bottom - menuH);
      }
      x = Math.max(
        0,
        Math.min(x, this.scene.scale.width - columns * this.widthPx),
      );
    }
    return { x, y, optH, columns, rows, count };
  }

  /** Height of one option row in the open menu (finger-sized on phones). */
  optionRowHeight(): number {
    return touchSize(this.heightPx);
  }

  /**
   * Resize the dropdown in place (layout-driven). Updates the art, label,
   * arrow, focus ring and hit rectangle; an open menu is re-rendered.
   */
  setSize(width: number, height: number): this {
    // A scene can hold a reference to a dropdown from its previous run; once
    // destroyed its children have no geometry left to resize.
    if (!this.scene) return this;
    super.setSize(width, height);
    const theme = getTheme();
    this.widthPx = width;
    this.heightPx = height;
    this.bg.setSize(width, height);
    this.border.setSize(width, height);
    this.label.setPosition(theme.spacing.sm, Math.floor(height / 2));
    this.arrow.setPosition(
      width - theme.spacing.sm - 12,
      Math.floor(height / 2),
    );
    this.focusRing.setPosition(0, 0);
    this.focusRing.setSize(width, height);
    this.setHitArea();
    if (this.dropdownOpen) {
      this.renderDropdownItems();
    }
    return this;
  }

  // ── Focusable ────────────────────────────────────────────────────────────

  setFocus(focused: boolean): void {
    if (focused) {
      this.focusManager?.setFocus(this);
    } else if (this.isFocused) {
      this.focusManager?.setFocus(null);
    }
  }

  focus(): void {
    if (this.isFocused) return;
    this.isFocused = true;
    this.focusRing.setVisible(true);
  }

  blur(): void {
    if (!this.isFocused) return;
    this.isFocused = false;
    this.focusRing.setVisible(false);
    if (this.dropdownOpen) this.closeDropdown();
  }

  isFocusable(): boolean {
    return this.visible && this.active;
  }

  private handleKey(event: KeyboardEvent): void {
    if (!this.isFocused || !this.visible) return;
    if (this.dropdownOpen) {
      if (event.code === "ArrowDown") {
        const next =
          (this.highlightedIndex + 1 + this.options.length) %
          this.options.length;
        this.setHighlight(next);
        this.ensureVisible(next);
        event.preventDefault();
      } else if (event.code === "ArrowUp") {
        const prev =
          (this.highlightedIndex - 1 + this.options.length) %
          this.options.length;
        this.setHighlight(prev);
        this.ensureVisible(prev);
        event.preventDefault();
      } else if (event.code === "Enter" || event.code === "Space") {
        if (this.highlightedIndex >= 0) {
          this.commitSelection(this.highlightedIndex);
        }
        event.preventDefault();
      } else if (event.code === "Escape") {
        this.closeDropdown();
        event.preventDefault();
      }
    } else {
      if (event.code === "Enter" || event.code === "Space") {
        this.openDropdown();
        event.preventDefault();
      } else if (event.code === "ArrowDown" || event.code === "ArrowUp") {
        this.openDropdown();
        event.preventDefault();
      }
    }
  }

  /** Scroll `scrollTop` so that `index` is within the visible window. */
  private ensureVisible(index: number): void {
    const capacity = this.visibleCapacity();
    const visibleEnd = this.scrollTop + capacity - 1;
    if (index < this.scrollTop) {
      this.scrollTop = index;
      this.renderDropdownItems();
      this.setHighlight(index);
    } else if (index > visibleEnd) {
      this.scrollTop = index - capacity + 1;
      this.renderDropdownItems();
      this.setHighlight(index);
    }
  }

  private setHighlight(index: number): void {
    const theme = getTheme();
    if (this.highlightedIndex >= 0) {
      const prev = this.optionBgsMap.get(this.highlightedIndex);
      if (prev) {
        prev.setFillStyle(
          this.highlightedIndex === this.selectedIndex
            ? theme.colors.buttonHover
            : theme.colors.headerBg,
        );
      }
    }
    this.highlightedIndex = index;
    const curr = this.optionBgsMap.get(index);
    if (curr) {
      curr.setFillStyle(theme.colors.rowHover);
    }
  }

  private commitSelection(index: number): void {
    playUiSfx("ui_click");
    this.selectedIndex = index;
    this.label.setText(this.options[index].label);
    this.closeDropdown();
    this.onChangeFn?.(this.options[index].value, index);
  }

  getSelectedIndex(): number {
    return this.selectedIndex;
  }

  getSelectedValue(): string {
    return this.options[this.selectedIndex]?.value ?? "";
  }

  setSelectedIndex(index: number): void {
    if (index < 0 || index >= this.options.length) return;
    this.selectedIndex = index;
    this.label.setText(this.options[index].label);
  }

  private openDropdown(): void {
    if (this.dropdownOpen) return;
    this.dropdownOpen = true;
    playUiSfx("ui_click");

    // Centre the window on the selected item, clamped to valid range.
    const capacity = this.visibleCapacity();
    const maxTop = Math.max(0, this.options.length - capacity);
    this.scrollTop = Math.max(
      0,
      Math.min(maxTop, this.selectedIndex - Math.floor(capacity / 2)),
    );

    this.renderDropdownItems();
    this.highlightedIndex = -1;
    this.setHighlight(this.selectedIndex);

    // Mouse-wheel scrolling.
    const canvas = this.scene.game.canvas;
    this.wheelHandler = (e: WheelEvent) => {
      if (!this.dropdownOpen) return;
      const delta = e.deltaY > 0 ? 1 : -1;
      const newTop = Math.max(
        0,
        Math.min(
          Math.max(0, this.options.length - this.visibleCapacity()),
          this.scrollTop + delta,
        ),
      );
      if (newTop !== this.scrollTop) {
        this.scrollTop = newTop;
        const prevHighlight = this.highlightedIndex;
        this.renderDropdownItems();
        // Re-apply highlight if still visible, else clear it.
        if (
          prevHighlight >= this.scrollTop &&
          prevHighlight < this.scrollTop + this.visibleCapacity()
        ) {
          this.setHighlight(prevHighlight);
        } else {
          this.highlightedIndex = -1;
        }
        e.preventDefault();
      }
    };
    canvas.addEventListener("wheel", this.wheelHandler, { passive: false });

    // Click-away listener — delayed so the current click doesn't fire it.
    this.scene.time.delayedCall(50, () => {
      if (!this.dropdownOpen) return;
      this.canvasClickHandler = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const clickX = (e.clientX - rect.left) * scaleX;
        const clickY = (e.clientY - rect.top) * scaleY;

        // The trigger's own handler closes the menu; closing here as well
        // would make that handler reopen it.
        const world = this.getWorldTransformMatrix();
        const area = this.bg.input?.hitArea as
          | Phaser.Geom.Rectangle
          | undefined;
        const within = (
          r: { x: number; y: number; width: number; height: number },
          x: number,
          y: number,
        ) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
        const onTrigger =
          !!area && within(area, clickX - world.tx, clickY - world.ty);

        if (!onTrigger && !within(this.menuRect, clickX, clickY)) {
          this.closeDropdown();
        }
      };
      canvas.addEventListener("pointerdown", this.canvasClickHandler);
    });
  }

  /**
   * (Re-)render the visible window of option rows. Destroys any existing
   * overlay objects first, then creates rows for
   * [scrollTop, scrollTop + maxVisible).
   */
  private renderDropdownItems(): void {
    for (const obj of this.overlayObjects) {
      obj.destroy();
    }
    this.overlayObjects = [];
    this.optionBgsMap.clear();

    const theme = getTheme();
    const menu = this.menuGeometry();
    const { optH, count: visibleCount } = menu;
    this.menuRect = {
      x: menu.x,
      y: menu.y,
      width: menu.columns * this.widthPx,
      height: menu.rows * optH,
    };
    const end = Math.min(this.scrollTop + visibleCount, this.options.length);

    // Up-scroll indicator
    if (this.scrollTop > 0) {
      const indY = menu.y - Math.floor(optH * 0.35);
      const ind = this.scene.add
        .text(
          menu.x + Math.floor(this.widthPx / 2),
          indY,
          `\u25B2 ${this.scrollTop} more`,
          {
            fontSize: `${Math.max(9, this.fontSize - 3)}px`,
            fontFamily: theme.fonts.body.family,
            color: colorToString(theme.colors.textDim),
          },
        )
        .setOrigin(0.5, 1)
        .setDepth(1003);
      this.overlayObjects.push(ind);
    }

    for (let i = this.scrollTop; i < end; i++) {
      const slot = i - this.scrollTop;
      const opt = this.options[i];
      const optX = menu.x + Math.floor(slot / menu.rows) * this.widthPx;
      const optY = menu.y + (slot % menu.rows) * optH;
      const isSelected = i === this.selectedIndex;

      const optBg = this.scene.add
        .rectangle(
          optX,
          optY,
          this.widthPx,
          optH,
          isSelected ? theme.colors.buttonHover : theme.colors.headerBg,
        )
        .setOrigin(0, 0)
        .setDepth(1000);
      this.overlayObjects.push(optBg);
      this.optionBgsMap.set(i, optBg);

      const optBorder = this.scene.add
        .rectangle(optX, optY, this.widthPx, optH)
        .setOrigin(0, 0)
        .setStrokeStyle(
          1,
          isSelected ? theme.colors.accent : theme.colors.panelBorder,
        )
        .setFillStyle(0x000000, 0)
        .setDepth(1001);
      this.overlayObjects.push(optBorder);

      const optLabel = this.scene.add
        .text(optX + theme.spacing.sm, optY + Math.floor(optH / 2), opt.label, {
          fontSize: `${this.fontSize}px`,
          fontFamily: theme.fonts.body.family,
          color: colorToString(
            isSelected ? theme.colors.accent : theme.colors.text,
          ),
        })
        .setOrigin(0, 0.5)
        .setDepth(1002);
      this.overlayObjects.push(optLabel);

      optBg.setInteractive(
        new Phaser.Geom.Rectangle(0, 0, this.widthPx, optH),
        Phaser.Geom.Rectangle.Contains,
      );
      if (optBg.input) optBg.input.cursor = "pointer";

      optBg.on("pointerover", () => {
        optBg.setFillStyle(theme.colors.rowHover);
      });
      optBg.on("pointerout", () => {
        optBg.setFillStyle(
          i === this.selectedIndex
            ? theme.colors.buttonHover
            : theme.colors.headerBg,
        );
      });

      const selectIdx = i;
      optBg.on("pointerdown", () => {
        this.commitSelection(selectIdx);
      });
    }

    // Down-scroll indicator
    const remaining = this.options.length - end;
    if (remaining > 0) {
      const indY = menu.y + visibleCount * optH + Math.floor(optH * 0.35);
      const ind = this.scene.add
        .text(
          menu.x + Math.floor(this.widthPx / 2),
          indY,
          `\u25BC ${remaining} more`,
          {
            fontSize: `${Math.max(9, this.fontSize - 3)}px`,
            fontFamily: theme.fonts.body.family,
            color: colorToString(theme.colors.textDim),
          },
        )
        .setOrigin(0.5, 0)
        .setDepth(1003);
      this.overlayObjects.push(ind);
    }
  }

  private closeDropdown(): void {
    if (!this.dropdownOpen) return;
    this.dropdownOpen = false;

    for (const obj of this.overlayObjects) {
      obj.destroy();
    }
    this.overlayObjects = [];
    this.optionBgsMap.clear();
    this.highlightedIndex = -1;

    if (this.canvasClickHandler) {
      this.scene.game.canvas.removeEventListener(
        "pointerdown",
        this.canvasClickHandler,
      );
      this.canvasClickHandler = null;
    }

    if (this.wheelHandler) {
      this.scene.game.canvas.removeEventListener("wheel", this.wheelHandler);
      this.wheelHandler = null;
    }

    const theme = getTheme();
    this.bg.setFillStyle(theme.colors.buttonBg);
  }

  destroy(fromScene?: boolean): void {
    if (this.keyHandler && this.scene) {
      this.scene.input.keyboard?.off("keydown", this.keyHandler);
      this.keyHandler = null;
    }
    this.focusManager?.unregister(this);
    this.focusManager = null;
    this.layoutUnsub?.();
    this.layoutUnsub = null;
    this.closeDropdown();
    super.destroy(fromScene);
  }
}
