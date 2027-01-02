import type * as Phaser from "phaser";
import { getTheme } from "../Theme.ts";

/**
 * Create a hidden focus-ring rectangle sized to wrap a widget of the given
 * pixel bounds. The ring is drawn with theme-driven stroke color/width and
 * sits `theme.focusRing.offset` pixels outside the widget on every side.
 *
 * Caller is responsible for adding the returned rectangle to a container
 * (so it inherits the parent transform) and toggling visibility on
 * focus / blur.
 */
export function createFocusRing(
  scene: Phaser.Scene,
  width: number,
  height: number,
  originX = 0,
  originY = 0,
): Phaser.GameObjects.Rectangle {
  const theme = getTheme();
  const offset = theme.focusRing.offset;
  return (
    scene.add
      .rectangle(
        originX - offset,
        originY - offset,
        width + offset * 2,
        height + offset * 2,
      )
      .setOrigin(0, 0)
      .setStrokeStyle(theme.focusRing.width, theme.focusRing.color)
      .setFillStyle(0x000000, 0)
      .setVisible(false)
      // Tag so callers/tests can distinguish a focus ring from ordinary
      // stroked panel/border rectangles (which share fillAlpha 0 + stroke).
      .setData("focusRing", true)
      .setName("focus-ring")
  );
}

/**
 * Anything that participates in keyboard focus traversal.
 *
 * Components implement this so the {@link FocusManager} can move focus among
 * them with Tab/Shift+Tab. Implementations are responsible for showing /
 * hiding their focus ring inside `focus()` / `blur()`.
 */
export interface Focusable {
  /** Mark this widget as focused (show focus ring, accept key input). */
  focus(): void;
  /** Mark this widget as no longer focused (hide focus ring). */
  blur(): void;
  /**
   * Return true when this widget is currently eligible for focus
   * (visible, enabled, attached to the scene). Disabled or hidden widgets
   * should return false so the manager skips over them.
   */
  isFocusable(): boolean;
}

/**
 * Per-scene keyboard focus tracker.
 *
 * The manager owns:
 *   - The set of {@link Focusable} widgets registered against the scene.
 *   - The currently focused widget (or `null`).
 *   - A keyboard listener that handles Tab / Shift+Tab traversal.
 *
 * Use {@link FocusManager.forScene} to retrieve the scene-scoped instance.
 * One manager is lazily created per scene and torn down on scene shutdown.
 */
export class FocusManager {
  private static readonly registry = new WeakMap<Phaser.Scene, FocusManager>();
  private static readonly allManagers = new Set<FocusManager>();
  private static readonly suspensionTokens = new Set<object>();
  private static readonly handledEvents = new WeakSet<object>();
  private static readonly trapStack: object[] = [];
  /** Widget -> owning trap token, for widgets trapped inside a layer/panel. */
  private static readonly trapOwners = new WeakMap<object, object>();
  /** Record that `widget` lives inside trap `token` (e.g. an overlay layer). */
  static assignTrap(widget: object, token: object): void {
    FocusManager.trapOwners.set(widget, token);
  }
  /** Drop any trap assignment for `widget` (layer/panel destroyed). */
  static unassignTrap(widget: object): void {
    FocusManager.trapOwners.delete(widget);
  }
  /**
   * Whether a keyboard activation for `widget` may proceed. While nothing is
   * suspended this is always true. While suspended, only widgets assigned to
   * the *topmost* trap may activate — background widgets stay inert and
   * widgets in a covered (non-top) trap stay inert too. Unassigned widgets
   * are denied while suspended.
   */
  static isKeyAllowed(widget: object): boolean {
    if (!FocusManager.suspended) return true;
    const owner = FocusManager.trapOwners.get(widget);
    return owner !== undefined && FocusManager.isTopTrap(owner);
  }
  static pushTrap(token: object): void {
    if (!FocusManager.trapStack.includes(token))
      FocusManager.trapStack.push(token);
  }
  static popTrap(token: object): void {
    const idx = FocusManager.trapStack.indexOf(token);
    if (idx >= 0) FocusManager.trapStack.splice(idx, 1);
  }
  static isTopTrap(token: object): boolean {
    return FocusManager.trapStack.at(-1) === token;
  }
  private savedFocus: Focusable | null = null;

  /** Pause all managers' Tab handling and hide their focused rings. */
  static suspendAll(token: object): void {
    if (FocusManager.suspensionTokens.has(token)) return;
    FocusManager.suspensionTokens.add(token);
    for (const mgr of FocusManager.allManagers) mgr.suspend();
  }

  /** Resume; restores stashed focus only when the last token is released. */
  static resumeAll(token: object): void {
    if (!FocusManager.suspensionTokens.delete(token)) return;
    if (FocusManager.suspensionTokens.size === 0) {
      for (const mgr of FocusManager.allManagers) mgr.resume();
    }
  }

  static get suspended(): boolean {
    return FocusManager.suspensionTokens.size > 0;
  }

  private readonly widgets: Focusable[] = [];
  private focused: Focusable | null = null;
  private destroyed = false;
  private readonly scene: Phaser.Scene;
  private readonly keyHandler: (event: KeyboardEvent) => void;

  private constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.keyHandler = (event: KeyboardEvent) => this.handleKey(event);
    scene.input.keyboard?.on("keydown", this.keyHandler);
    scene.events.once("shutdown", () => this.destroy());
    scene.events.once("destroy", () => this.destroy());
    FocusManager.allManagers.add(this);
  }

  /**
   * Get (or lazily create) the FocusManager for the given scene.
   * Returns `null` on already-destroyed scenes.
   */
  static forScene(scene: Phaser.Scene): FocusManager {
    let mgr = FocusManager.registry.get(scene);
    if (!mgr) {
      mgr = new FocusManager(scene);
      FocusManager.registry.set(scene, mgr);
    }
    return mgr;
  }

  /** Test-only: discard any cached manager for the given scene. */
  static reset(scene: Phaser.Scene): void {
    const existing = FocusManager.registry.get(scene);
    if (existing) {
      existing.destroy();
      FocusManager.registry.delete(scene);
    }
  }

  register(widget: Focusable): void {
    if (this.destroyed) return;
    if (!this.widgets.includes(widget)) {
      this.widgets.push(widget);
    }
  }

  unregister(widget: Focusable): void {
    const idx = this.widgets.indexOf(widget);
    if (idx >= 0) this.widgets.splice(idx, 1);
    if (this.focused === widget) {
      this.focused = null;
    }
  }

  /** Currently focused widget, or `null`. */
  getFocused(): Focusable | null {
    return this.focused;
  }

  /** All registered widgets, in insertion (tab) order. */
  getWidgets(): readonly Focusable[] {
    return this.widgets;
  }

  /**
   * Focus a specific widget. Blurs the previous one. No-op if `widget` is
   * not currently focusable.
   */
  setFocus(widget: Focusable | null): void {
    if (this.focused === widget) return;
    if (widget && !widget.isFocusable()) return;
    if (this.focused) {
      this.focused.blur();
    }
    for (const mgr of FocusManager.allManagers) {
      if (mgr !== this && mgr.focused) {
        mgr.focused.blur();
        mgr.focused = null;
      }
    }
    this.focused = widget;
    if (widget) widget.focus();
  }

  /** Cycle focus across ALL live managers as one unified ring. */
  private static cycleGlobal(direction: 1 | -1): void {
    const entries: Array<{ mgr: FocusManager; widget: Focusable }> = [];
    for (const mgr of FocusManager.allManagers) {
      if (mgr.destroyed) continue;
      for (const w of mgr.widgets) {
        if (w.isFocusable()) entries.push({ mgr, widget: w });
      }
    }
    if (entries.length === 0) return;
    let idx = entries.findIndex((e) => e.mgr.focused === e.widget);
    if (idx < 0) idx = direction === 1 ? -1 : 0;
    const next = entries[(idx + direction + entries.length) % entries.length];
    // Blur any other manager's focus before focusing, so exactly one ring.
    for (const mgr of FocusManager.allManagers) {
      if (mgr !== next.mgr && mgr.focused) {
        mgr.focused.blur();
        mgr.focused = null;
      }
    }
    next.mgr.setFocus(next.widget);
  }

  /** Move focus to the next focusable widget. Wraps around. */
  focusNext(): void {
    FocusManager.cycleGlobal(1);
  }

  /** Move focus to the previous focusable widget. Wraps around. */
  focusPrev(): void {
    FocusManager.cycleGlobal(-1);
  }

  private suspend(): void {
    if (this.focused) {
      this.savedFocus = this.focused;
      this.focused.blur();
      this.focused = null;
    }
  }

  private resume(): void {
    if (this.savedFocus) {
      const w = this.savedFocus;
      this.savedFocus = null;
      if (w.isFocusable()) this.setFocus(w);
    }
  }

  private handleKey(event: KeyboardEvent): void {
    if (this.destroyed || FocusManager.suspended) return;
    // One unified ring: first manager to see a Tab event wins; other
    // scenes' managers ignore the same event object.
    if (FocusManager.handledEvents.has(event)) return;
    FocusManager.handledEvents.add(event);
    if (event.code !== "Tab") return;
    if (event.shiftKey) {
      this.focusPrev();
    } else {
      this.focusNext();
    }
    event.preventDefault();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.scene.input.keyboard?.off("keydown", this.keyHandler);
    if (this.focused) this.focused.blur();
    this.focused = null;
    this.widgets.length = 0;
    FocusManager.registry.delete(this.scene);
    FocusManager.allManagers.delete(this);
    this.savedFocus = null;
  }
}
