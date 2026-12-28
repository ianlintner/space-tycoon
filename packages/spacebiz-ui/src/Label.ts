import * as Phaser from "phaser";
import { getTheme, colorToString } from "./Theme.ts";
import { isTouchLayout } from "./TouchTarget.ts";
import { onLayoutChange } from "./layout/layoutChange.ts";

export type LabelStyle = "display" | "heading" | "body" | "caption" | "value";

export interface LabelConfig {
  x: number;
  y: number;
  text: string;
  style?: LabelStyle;
  color?: number;
  maxWidth?: number;
  glow?: boolean;
}

/**
 * Phone-landscape FIT scaling is ~0.76 at 750x342 (and ~0.59 at 568x320):
 * a 13px theme caption renders at 9.9 CSS px. Lift captions to 16 virtual px
 * (>= 12 CSS px at 0.76, ~9.4 at 0.59) so next-step prompts and HUD readouts
 * stay readable without changing desktop typography.
 */
export const TOUCH_CAPTION_FONT_SIZE = 16;

/** Rendered font size for a label style on the current layout. */
export function labelFontSize(style: LabelStyle): number {
  const theme = getTheme();
  const fontConfig = theme.fonts[style];
  if (style === "caption" && isTouchLayout()) {
    return Math.max(fontConfig.size, TOUCH_CAPTION_FONT_SIZE);
  }
  return fontConfig.size;
}

export class Label extends Phaser.GameObjects.Text {
  private readonly labelStyle: LabelStyle;
  private layoutUnsub: (() => void) | null = null;
  /** Size this class last chose; anything else was set by the caller. */
  private layoutFontSize: number;

  constructor(scene: Phaser.Scene, config: LabelConfig) {
    const theme = getTheme();
    const style = config.style ?? "body";
    const fontConfig = theme.fonts[style];
    const color = config.color ?? theme.colors.text;

    super(scene, config.x, config.y, config.text, {
      fontSize: `${labelFontSize(style)}px`,
      fontFamily: fontConfig.family,
      color: colorToString(color),
      wordWrap: config.maxWidth ? { width: config.maxWidth } : undefined,
    });
    this.labelStyle = style;
    this.layoutFontSize = labelFontSize(style);

    this.setShadow(0, 1, "#000000", 4, true, true);

    if (config.glow) {
      this.setShadow(2, 2, colorToString(theme.colors.accent), 8, true, true);
    }

    // Re-apply the phone caption size when the layout switches desktop <->
    // phone after construction (a caption created at desktop size must still
    // reach 12 CSS px once the canvas becomes short).
    this.layoutUnsub = onLayoutChange(scene, () => this.refreshFontSize());

    scene.add.existing(this);
  }

  /**
   * Recompute the rendered font size for the current layout. A size the caller
   * authored with setFontSize() is left alone.
   */
  refreshFontSize(): void {
    const size = labelFontSize(this.labelStyle);
    if (size === this.layoutFontSize) return;
    if (this.style.fontSize !== `${this.layoutFontSize}px`) return;
    this.layoutFontSize = size;
    this.setFontSize(size);
  }

  override destroy(fromScene?: boolean): void {
    this.layoutUnsub?.();
    this.layoutUnsub = null;
    super.destroy(fromScene);
  }

  /**
   * Resize the label's bounds. Updates the inherited `width`/`height` so
   * Phaser layout machinery sees the new dimensions, and rewires the
   * text's wordWrap width so long strings reflow inside the new bounds.
   *
   * Phaser's underlying `Text` measures its own pixel size from the glyphs;
   * `setSize` does not literally stretch the text. The behaviour we want
   * for a layout-driven Label is "give me a text widget that wraps at this
   * width" — so wrap-width is the load-bearing side effect.
   */
  override setSize(width: number, height: number): this {
    super.setSize(width, height);
    this.setWordWrapWidth(width);
    return this;
  }

  setLabelColor(color: number): this {
    this.setColor(colorToString(color));
    return this;
  }

  setGlow(enabled: boolean): this {
    const theme = getTheme();
    if (enabled) {
      this.setShadow(2, 2, colorToString(theme.colors.accent), 8, true, true);
    } else {
      this.setShadow(0, 0, "transparent", 0, false, false);
    }
    return this;
  }
}
