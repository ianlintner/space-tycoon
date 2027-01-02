import * as Phaser from "phaser";
import { DEPTH_MODAL } from "./DepthLayers.ts";
import { FocusManager } from "./foundation/FocusManager.ts";
import type { Focusable } from "./foundation/FocusManager.ts";

export interface SceneUiLayerOptions {
  key?: string;
  /**
   * Scene that must be active for this layer's copy to make sense. Purely
   * descriptive for read-only QA introspection; it does not change UI behaviour.
   */
  targetScene?: string;
}

export interface SceneUiOverlayOptions {
  alpha?: number;
  color?: number;
  closeOnPointerUp?: boolean;
  onPointerUp?: () => void;
  activationDelayMs?: number;
}

/** Cached director instances for read-only QA introspection. */
const directors = new Set<SceneUiDirector>();

type GameObjectWithText = Phaser.GameObjects.GameObject & {
  text?: string;
};

/** Read-only snapshot of one open UI layer, including its visible copy. */
export interface UiLayerInfo {
  scene: string;
  key: string | null;
  texts: string[];
  targetScene?: string;
}

/**
 * UI layers currently open in active scenes, across all live scenes. Used by
 * the testing facade's `__sft.modalStack()`; it does not mutate or close
 * anything. Sleeping/hidden scenes are omitted, matching `__sft.list()`.
 */
export function listOpenUiLayers(): UiLayerInfo[] {
  const out: UiLayerInfo[] = [];
  for (const director of directors) {
    if (!director.isSceneActive()) continue;
    for (const layer of director.openLayersSnapshot()) out.push(layer);
  }
  return out;
}

export class SceneUiDirector {
  private keyedLayers = new Map<string, SceneUiLayer>();
  private anonymousLayers = new Set<SceneUiLayer>();
  private scene: Phaser.Scene;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.scene.events.once("shutdown", () => this.destroy());
    directors.add(this);
  }

  openLayer(options: SceneUiLayerOptions = {}): SceneUiLayer {
    const { key, targetScene } = options;
    if (key) {
      this.keyedLayers.get(key)?.destroy();
    }

    const layer = new SceneUiLayer(this.scene, this, key, targetScene);
    if (key) {
      this.keyedLayers.set(key, layer);
    } else {
      this.anonymousLayers.add(layer);
    }
    return layer;
  }

  /**
   * Returns true if a layer with the given key is currently open. Use this to
   * coordinate between independent modal-opening systems (e.g. block a flavor
   * adviser intro from layering on top of a turn-end dialogue drain).
   */
  hasLayer(key: string): boolean {
    return this.keyedLayers.has(key);
  }

  /** Returns true if any keyed or anonymous layer is currently open. */
  hasAnyLayer(): boolean {
    return this.keyedLayers.size > 0 || this.anonymousLayers.size > 0;
  }

  /** Mirrors the QA widget registry's active-scene filter for modal reports. */
  isSceneActive(): boolean {
    const sys = this.scene.sys;
    return Boolean(sys && (sys.isActive() || sys.isVisible()));
  }

  /** Read-only snapshot of every open layer, for QA modal-stack assertions. */
  openLayersSnapshot(): UiLayerInfo[] {
    return [...this.keyedLayers.values(), ...this.anonymousLayers.values()].map(
      (layer) => layer.describe(this.scene.scene?.key ?? "UnknownScene"),
    );
  }

  /** Destroy only the layer registered under `key`; other open layers stay. */
  closeLayer(key: string): boolean {
    const layer = this.keyedLayers.get(key);
    if (!layer) return false;
    // `destroy()` runs onDestroy callbacks, which may open a replacement layer
    // under the same key — so unregister by identity instead of deleting the
    // key afterwards, which would orphan that replacement.
    layer.destroy();
    return true;
  }

  closeAll(): void {
    const layers = [
      ...this.keyedLayers.values(),
      ...this.anonymousLayers.values(),
    ];
    for (const layer of layers) {
      layer.destroy();
    }
  }

  destroy(): void {
    directors.delete(this);
    this.closeAll();
    this.keyedLayers.clear();
    this.anonymousLayers.clear();
  }

  unregister(layer: SceneUiLayer): void {
    if (layer.key) {
      if (this.keyedLayers.get(layer.key) === layer) {
        this.keyedLayers.delete(layer.key);
      }
      return;
    }

    this.anonymousLayers.delete(layer);
  }
}

export class SceneUiLayer {
  private static overlayStack: SceneUiLayer[] = [];
  private objects: Phaser.GameObjects.GameObject[] = [];
  private destroyCallbacks: (() => void)[] = [];
  private layerFocusables: Focusable[] = [];
  private layerFocusedIndex = -1;
  private overlaySuspended = false;
  private readonly layerKeyHandler = (event: KeyboardEvent) => {
    if (!this.overlaySuspended || event.code !== "Tab") return;
    if (
      SceneUiLayer.overlayStack.at(-1) !== this ||
      !FocusManager.isTopTrap(this)
    )
      return;
    const widgets = this.layerFocusables.filter((w) => w.isFocusable());
    if (widgets.length === 0) {
      event.preventDefault();
      return;
    }
    const cur =
      this.layerFocusedIndex >= 0 ? widgets[this.layerFocusedIndex] : undefined;
    let idx = cur ? widgets.indexOf(cur) : -1;
    if (idx < 0) idx = event.shiftKey ? 0 : -1;
    const next =
      widgets[
        (idx + (event.shiftKey ? -1 : 1) + widgets.length) % widgets.length
      ];
    widgets.forEach((w) => {
      if (w !== next) w.blur();
    });
    this.layerFocusedIndex = widgets.indexOf(next);
    next.focus();
    event.preventDefault();
  };

  /** Track a Focusable widget trapped inside this (overlay) layer. */
  trackFocusable(widget: Focusable): Focusable {
    if (!this.layerFocusables.includes(widget))
      this.layerFocusables.push(widget);
    // Trapped widgets may activate on Enter/Space while this layer is the
    // topmost trap, even though scene focus is suspended.
    FocusManager.assignTrap(widget, this);
    return widget;
  }
  private isDestroyed = false;
  public readonly key?: string;
  public readonly targetScene?: string;
  private scene: Phaser.Scene;
  private director: SceneUiDirector;

  constructor(
    scene: Phaser.Scene,
    director: SceneUiDirector,
    key?: string,
    targetScene?: string,
  ) {
    this.scene = scene;
    this.director = director;
    this.key = key;
    this.targetScene = targetScene;
  }

  onDestroy(callback: () => void): void {
    this.destroyCallbacks.push(callback);
  }

  /** Read-only text snapshot of tracked, visible Text objects in this layer. */
  describe(sceneKey: string): UiLayerInfo {
    const texts: string[] = [];
    for (const object of this.objects) {
      const candidate = object as GameObjectWithText;
      if (typeof candidate.text !== "string") continue;
      if ("visible" in candidate && candidate.visible === false) continue;
      const trimmed = candidate.text.trim();
      if (trimmed) texts.push(trimmed);
    }
    const info: UiLayerInfo = { scene: sceneKey, key: this.key ?? null, texts };
    if (this.targetScene) info.targetScene = this.targetScene;
    return info;
  }

  track<T extends Phaser.GameObjects.GameObject>(object: T): T {
    this.objects.push(object);
    // Auto-register Focusable controls (e.g. Button) trapped in overlay layers.
    if (
      typeof (object as unknown as Focusable).isFocusable === "function" &&
      typeof (object as unknown as Focusable).focus === "function"
    ) {
      this.trackFocusable(object as unknown as Focusable);
    }
    // Ensure tracked objects are on the scene's display list so they render.
    if (!this.scene.children.exists(object)) {
      this.scene.add.existing(object);
    }
    return object;
  }

  trackMany<T extends Phaser.GameObjects.GameObject>(...objects: T[]): T[] {
    for (const object of objects) {
      this.track(object);
    }
    return objects;
  }

  /**
   * Whether the owning scene can still host display objects. False once the
   * scene has been shut down/destroyed (its camera manager and factories are
   * torn down), e.g. when a queued modal callback fires after a scene switch.
   */
  isSceneUsable(): boolean {
    return Boolean(this.scene.cameras?.main && this.scene.add);
  }

  /**
   * Adds a full-screen dimming overlay. Returns `undefined` (and closes this
   * layer) when the owning scene is already gone, instead of throwing.
   */
  createOverlay(
    options: SceneUiOverlayOptions = {},
  ): Phaser.GameObjects.Rectangle | undefined {
    if (!this.isSceneUsable()) {
      this.destroy();
      return undefined;
    }
    const camera = this.scene.cameras.main;
    const activationDelayMs = options.activationDelayMs ?? 0;
    const overlay = this.scene.add
      .rectangle(
        0,
        0,
        camera.width,
        camera.height,
        options.color ?? 0x000000,
        options.alpha ?? 0.6,
      )
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL - 1);

    FocusManager.pushTrap(this);
    FocusManager.suspendAll(this);
    this.overlaySuspended = true;
    if (!SceneUiLayer.overlayStack.includes(this))
      SceneUiLayer.overlayStack.push(this);
    this.scene.input.keyboard?.on("keydown", this.layerKeyHandler);
    const armOverlay = () => {
      // The layer can be dismissed (or its scene shut down) during the
      // activation delay. Phaser detaches `scene` from destroyed objects, so
      // touching setInteractive() on one throws TypeError reading 'sys'.
      if (this.isDestroyed || !overlay.scene || overlay.active === false)
        return;
      overlay.setInteractive();
      overlay.on("pointerup", () => {
        options.onPointerUp?.();
        if (options.closeOnPointerUp) {
          this.destroy();
        }
      });
    };

    if (activationDelayMs <= 0) {
      armOverlay();
    } else {
      this.scene.time.delayedCall(activationDelayMs, armOverlay);
    }

    return this.track(overlay);
  }

  destroy(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    if (this.overlaySuspended) {
      FocusManager.popTrap(this);
      this.overlaySuspended = false;
      SceneUiLayer.overlayStack = SceneUiLayer.overlayStack.filter(
        (l) => l !== this,
      );
      this.scene.input.keyboard?.off("keydown", this.layerKeyHandler);
      this.layerFocusables.forEach((w) => {
        FocusManager.unassignTrap(w);
        w.blur();
      });
      this.layerFocusables = [];
      this.layerFocusedIndex = -1;
      FocusManager.resumeAll(this);
    }

    for (const cb of this.destroyCallbacks) {
      cb();
    }
    this.destroyCallbacks = [];

    for (const object of [...this.objects].reverse()) {
      if (object.scene) {
        object.destroy();
      }
    }
    this.objects = [];
    this.director.unregister(this);
  }
}
