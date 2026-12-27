import { getLayout } from "../Layout.ts";
import type { LayoutMetrics } from "../Layout.ts";

/**
 * Subscribe a widget to layout changes (viewport resize / phone rotation).
 *
 * Widgets that size their hit zone or text from the layout at construction
 * need to refresh when the layout changes — otherwise an existing button
 * keeps its desktop hit zone after the game switches into the short
 * phone-landscape canvas (or the reverse).
 *
 * The Phaser scene's scale `resize` event is used directly (literal, not
 * Phaser.Scenes.Events — this module stays Phaser-free so Node unit tests
 * can import it). Cleanup runs on both `destroy` and scene shutdown.
 */

type LayoutListener = (metrics: LayoutMetrics) => void;

interface ScaleLike {
  on(event: "resize", fn: () => void): unknown;
  off(event: "resize", fn: () => void): unknown;
}

interface EmitterLike {
  once(event: string, fn: () => void): unknown;
  off?(event: string, fn: () => void): unknown;
}

interface SceneLike {
  scale?: ScaleLike;
  events?: EmitterLike;
}

const SCENE_SHUTDOWN = "shutdown";

/**
 * Subscribe `listener` to layout changes for `scene`. Returns an unsubscribe
 * function (call it from the widget's `destroy`).
 */
export function onLayoutChange(
  scene: SceneLike | null | undefined,
  listener: LayoutListener,
): () => void {
  const scale = scene?.scale;
  const events = scene?.events;
  if (!scale || typeof scale.on !== "function") {
    return () => {};
  }
  let active = true;
  const handler = () => {
    if (!active) return;
    listener(getLayout());
  };
  scale.on("resize", handler);
  const teardown = () => {
    if (!active) return;
    active = false;
    scale.off("resize", handler);
    events?.off?.(SCENE_SHUTDOWN, teardown);
  };
  events?.once(SCENE_SHUTDOWN, teardown);
  return teardown;
}
