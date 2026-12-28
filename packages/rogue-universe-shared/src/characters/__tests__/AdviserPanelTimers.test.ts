import { afterEach, describe, expect, it } from "vitest";
import type * as PhaserNS from "phaser";
import { mountComponent } from "../../../../spacebiz-ui/src/__tests__/_harness/index.ts";
import { AdviserPanel } from "../AdviserPanel.ts";
import { ADVISER_SHEET_KEY } from "../AdviserPortrait.ts";

/**
 * Component-level coverage for the adviser drawer's timer lifecycle that the
 * pure scheduling-rule tests cannot reach: the real Phaser `Time.TimerEvent`
 * callbacks and their cancellation. Regression guard for the flaky
 * sprint-visuals spec — a stale countdown or typewriter callback firing into
 * a closed / destroyed drawer used to cut the message short.
 *
 * The casts below read the panel's private fields on purpose: there is no
 * public hook for "which timer is armed", and the point of this test is to
 * drive the real `TimerEvent` callbacks the Clock would fire.
 */

let cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups) c();
  cleanups = [];
});

type TimerEvent = PhaserNS.Time.TimerEvent;

type PanelInternals = {
  showSingle(text: string, mood?: "standby" | "alert"): void;
  closeDrawer(): void;
  destroy(): void;
  isOpen: boolean;
  autoDismissTimer: TimerEvent | null;
  typewriterTimer: TimerEvent | null;
  slideTween: PhaserNS.Tweens.Tween | null;
  msgLabel: { text: string };
  drawerOpen: boolean;
};

async function mountPanel(): Promise<{
  panel: PanelInternals;
  scene: PhaserNS.Scene;
  destroy: () => void;
}> {
  const { component, scene, destroy } = await mountComponent((s) => {
    // Headless Phaser has no GL renderer, so the panel's procedural
    // spritesheet generator (`canvasTex.refresh()`) throws on `renderer.gl`.
    // Seed a plain canvas texture under the same key so the constructor sees
    // `textures.exists(ADVISER_SHEET_KEY)` and skips generation.
    if (!s.textures.exists(ADVISER_SHEET_KEY)) {
      s.textures.addCanvas(ADVISER_SHEET_KEY, document.createElement("canvas"));
    }
    return new AdviserPanel(s, {
      x: 40,
      y: 20,
      width: 220,
    }) as unknown as PanelInternals;
  });
  cleanups.push(destroy);
  return { panel: component, scene, destroy };
}

/** Run a Phaser TimerEvent's callback the way its clock would, then repeat. */
function fire(timer: TimerEvent | null, times = 1): void {
  if (!timer) return;
  const t = timer as unknown as {
    callback: (...a: unknown[]) => void;
    callbackScope?: unknown;
    args?: unknown[];
  };
  for (let i = 0; i < times; i++) {
    t.callback.apply(t.callbackScope, t.args ?? []);
  }
}

/**
 * `TimerEvent.remove(false)` (what `cancelAutoDismiss` calls) marks the event
 * as already dispatched, which makes the Clock skip its callback on every
 * later tick. That flag is the observable "countdown is cancelled" signal.
 */
function isCancelled(timer: TimerEvent | null): boolean {
  return (
    (timer as unknown as { hasDispatched?: boolean } | null)?.hasDispatched ===
    true
  );
}

/** Drive the slide tween to its `onComplete` (the headless clock never ticks). */
function completeSlide(tween: PhaserNS.Tweens.Tween | null): void {
  const t = tween as unknown as { onCompleteHandler?: () => void } | null;
  t?.onCompleteHandler?.();
}

describe("AdviserPanel timer lifecycle", () => {
  it("arms the auto-dismiss countdown only after the typewriter finishes", async () => {
    const { panel } = await mountPanel();
    const msg = "A short message.";
    panel.showSingle(msg, "standby");
    // Mid-typewriter: the typewriter timer is live, no countdown yet.
    expect(panel.typewriterTimer).not.toBeNull();
    expect(panel.autoDismissTimer).toBeNull();
    expect(panel.msgLabel.text).toBe("");

    // Fire the typewriter to completion. Its last-character callback must
    // arm the countdown exactly once.
    fire(panel.typewriterTimer, msg.length);
    expect(panel.msgLabel.text).toBe(msg);
    expect(panel.autoDismissTimer).not.toBeNull();
    expect(isCancelled(panel.autoDismissTimer)).toBe(false);
  }, 15000);

  it("the auto-dismiss callback closes the drawer, and closeDrawer cancels it", async () => {
    const { panel } = await mountPanel();
    panel.showSingle("Hello", "standby");
    fire(panel.typewriterTimer, "Hello".length);
    const timer = panel.autoDismissTimer;
    expect(timer).not.toBeNull();

    // The 60s callback clears its own slot and starts closeDrawer() (the
    // slide-out tween; drawerOpen flips when that tween completes).
    expect(panel.isOpen).toBe(true);
    fire(timer);
    expect(panel.autoDismissTimer).toBeNull();
    expect(panel.slideTween).not.toBeNull();
    completeSlide(panel.slideTween);
    expect(panel.drawerOpen).toBe(false);

    // Re-open; closeDrawer() must cancel (inert-mark) the pending countdown
    // so a later clock tick can never yank the drawer shut behind the user.
    panel.showSingle("Again", "standby");
    fire(panel.typewriterTimer, "Again".length);
    const second = panel.autoDismissTimer;
    expect(second).not.toBeNull();
    expect(isCancelled(second)).toBe(false);
    panel.closeDrawer();
    expect(panel.autoDismissTimer).toBeNull();
    expect(isCancelled(second)).toBe(true);
  }, 15000);

  it("a closed drawer cannot re-arm auto-dismiss from a late typewriter callback", async () => {
    const { panel } = await mountPanel();
    const msg = "A message long enough to outlive the drawer";
    panel.showSingle(msg, "standby");
    // Type halfway, capture the stale TimerEvent, then the user dismisses:
    // closeDrawer() slides the drawer out and its onComplete stops the
    // typewriter via stopTypewriter().
    fire(panel.typewriterTimer, 8);
    const staleTimer = panel.typewriterTimer as unknown as {
      callback?: (...a: unknown[]) => void;
      callbackScope?: unknown;
      args?: unknown[];
    };
    const staleCb = staleTimer.callback;
    expect(typeof staleCb).toBe("function");
    panel.closeDrawer();
    completeSlide(panel.slideTween);
    expect(panel.drawerOpen).toBe(false);
    expect(panel.typewriterTimer).toBeNull();
    expect(panel.autoDismissTimer).toBeNull();

    // stopTypewriter() destroyed the TimerEvent: Phaser nulls its `callback`,
    // so a queued Clock tick / a late invocation cannot type into the closed
    // drawer or reach the last-character branch that arms auto-dismiss.
    expect(staleTimer.callback).toBeUndefined();
    try {
      (staleTimer.callback as ((...a: unknown[]) => void) | undefined)?.apply(
        staleTimer.callbackScope,
        staleTimer.args ?? [],
      );
    } catch {
      // expected — the destroyed timer has no callback
    }
    expect(panel.autoDismissTimer).toBeNull();
    expect(panel.drawerOpen).toBe(false);
    expect(panel.isOpen).toBe(false);
  }, 15000);

  it("destroy() cancels both the countdown and any in-flight typewriter", async () => {
    const { panel } = await mountPanel();
    const msg = "A message long enough to still be typing";
    panel.showSingle(msg, "standby");
    // Finish the typewriter so the countdown is armed, then destroy.
    fire(panel.typewriterTimer, msg.length);
    const auto = panel.autoDismissTimer;
    expect(auto).not.toBeNull();
    expect(isCancelled(auto)).toBe(false);

    panel.destroy();
    expect(panel.autoDismissTimer).toBeNull();
    expect(panel.typewriterTimer).toBeNull();
    // The countdown was made inert on teardown.
    expect(isCancelled(auto)).toBe(true);
  }, 15000);
});
