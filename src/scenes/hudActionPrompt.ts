import * as Phaser from "phaser";
import type { GameState } from "../data/types.ts";

/**
 * The floating action prompt belongs to the persistent HUD overlay, so it is
 * only meaningful while the galaxy map is the active content scene during
 * planning. Any other scene owns that screen region and must not be covered
 * by a stale cross-scene prompt.
 *
 * Quarter-review scenes and non-planning phases are excluded explicitly so a
 * guide or stale prompt can never interrupt playback or the turn report.
 */
export function shouldShowActionPrompt(
  activeContentScene: string,
  phase: GameState["phase"],
): boolean {
  if (phase !== "planning") return false;
  if (isQuarterReviewScene(activeContentScene)) return false;
  if (activeContentScene === "GameOverScene") return false;
  return activeContentScene === "GalaxyMapScene";
}

/**
 * Scenes that make up the end-of-quarter flow (playback, then report). A story
 * beat must never open over them or navigate away from them: leaving playback
 * early abandons the quarter hand-off, and leaving the report skips results
 * the player cannot reopen.
 */
export function isQuarterReviewScene(sceneKey: string): boolean {
  return sceneKey === "SimPlaybackScene" || sceneKey === "TurnReportScene";
}

/**
 * Width of the action-prompt chip in virtual pixels. It is a fixed-size
 * right-edge chip: the guide label wraps inside the space the CTA/dismiss
 * controls leave, never against the full content width.
 */
export const ACTION_PROMPT_CHIP_WIDTH = 480;
/** Right-side map layer toolbar column reserved so the chip never collides. */
export const ACTION_PROMPT_RIGHT_RESERVE = 120;

/**
 * Horizontal room reserved on the right of the chip for the guide controls
 * (`Go →` and `×`). Both are centred on a finger-sized hit zone (at least
 * 44 CSS px on phones), so the reserved gap is derived from the touch target
 * instead of a hard-coded 13px text width.
 */
function guideControlSlot(buttonSize: number): number {
  return Math.max(buttonSize, 44);
}

/**
 * Right-anchored geometry for the action-prompt chip and the Guided First Year
 * CTA/dismiss controls. Kept pure so resize regressions can be unit tested;
 * the HUD applies these numbers in both create/relayout and updateActionPrompt.
 *
 * `buttonSize` is the finger-sized hit zone for the CTA/dismiss controls
 * (`touchSize(...)` in TouchTarget.ts: 44 CSS px on phones, the raw glyph box
 * on desktop).
 */
export function guidePromptGeometry(
  contentLeft: number,
  maxContentWidth: number,
  contentTop: number,
  guideActive: boolean,
  buttonSize = 16,
): {
  promptRight: number;
  promptY: number;
  labelX: number;
  labelWidth: number;
  ctaX: number;
  dismissX: number;
  buttonSize: number;
} {
  const promptRight =
    contentLeft + maxContentWidth - 8 - ACTION_PROMPT_RIGHT_RESERVE;
  const promptY = contentTop + 98;
  if (!guideActive) {
    return {
      promptRight,
      promptY,
      labelX: promptRight - 10,
      labelWidth: ACTION_PROMPT_CHIP_WIDTH - 20,
      ctaX: promptRight - 26,
      dismissX: promptRight - 78,
      buttonSize,
    };
  }
  const padding = 8;
  const chipLeft = promptRight - ACTION_PROMPT_CHIP_WIDTH;
  const slot = guideControlSlot(buttonSize);
  // Controls are centred inside fixed-width slots at the chip's right edge in
  // left-to-right order label | × | CTA: the primary CTA hugs the right
  // padding and the dismiss sits one slot to its left.
  const ctaX = promptRight - padding - slot / 2;
  const dismissX = ctaX - slot;
  // The label is right-origin and ends before the dismiss slot; its wrap
  // width is exactly what is left of the chip to the left of the controls.
  const labelRight = dismissX - slot / 2 - 6;
  const labelX = labelRight;
  const labelWidth = Math.max(120, labelRight - (chipLeft + padding));
  return {
    promptRight,
    promptY,
    labelX,
    labelWidth,
    ctaX,
    dismissX,
    buttonSize,
  };
}

/**
 * Phaser scene lifecycle status (from `src/scene/const.js`). A scene is safe to
 * touch between PENDING and SHUTDOWN — this includes CREATING, so helpers
 * called from `create()` still work. Once the Scene Manager shuts a scene down,
 * its DisplayList has destroyed every child; touching a destroyed Text crashes
 * inside `Frame.updateUVs`.
 */
const SCENE_STATUS_PENDING = Phaser.Scenes.PENDING;
const SCENE_STATUS_SHUTDOWN = Phaser.Scenes.SHUTDOWN;

export function isLiveHudSceneStatus(status: number): boolean {
  return status > SCENE_STATUS_PENDING && status < SCENE_STATUS_SHUTDOWN;
}

/**
 * A stopped HUD keeps its Scene instance while Phaser destroys its display
 * objects. Touching a destroyed Text (setText/setLabelColor) crashes in
 * `Frame.updateUVs` because its canvas texture frame is gone. Content scenes
 * can call back into `switchContentScene()` after the HUD has been stopped
 * (e.g. the E2E scene driver stops every scene before starting the target),
 * so shared HUD helpers must check liveness first.
 *
 * Object-level check retained as a second line of defence for a widget that
 * is re-parented or torn down while its scene is still live.
 */
export function isLiveHudLabel(
  label: { scene?: unknown; isDestroyed?: boolean } | undefined,
  hudScene: unknown,
): boolean {
  return Boolean(label?.scene === hudScene && !label?.isDestroyed);
}
