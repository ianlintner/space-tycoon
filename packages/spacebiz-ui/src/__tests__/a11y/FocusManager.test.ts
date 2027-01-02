import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type * as Phaser from "phaser";
import { FocusManager, type Focusable } from "../../foundation/FocusManager.ts";

/** Minimal scene-like stub good enough for FocusManager. */
function makeScene(): {
  scene: Phaser.Scene;
  fireKey: (event: KeyboardEvent) => void;
  shutdown: () => void;
} {
  const keyListeners: Array<(event: KeyboardEvent) => void> = [];
  const sceneListeners = new Map<string, Array<() => void>>();
  const scene = {
    input: {
      keyboard: {
        on: (_evt: string, fn: (event: KeyboardEvent) => void) => {
          keyListeners.push(fn);
        },
        off: (_evt: string, fn: (event: KeyboardEvent) => void) => {
          const idx = keyListeners.indexOf(fn);
          if (idx >= 0) keyListeners.splice(idx, 1);
        },
      },
    },
    events: {
      once: (evt: string, fn: () => void) => {
        const list = sceneListeners.get(evt) ?? [];
        list.push(fn);
        sceneListeners.set(evt, list);
      },
    },
  } as unknown as Phaser.Scene;
  return {
    scene,
    fireKey: (event) => keyListeners.slice().forEach((fn) => fn(event)),
    shutdown: () => {
      const list = sceneListeners.get("shutdown") ?? [];
      list.forEach((fn) => fn());
    },
  };
}

class FakeWidget implements Focusable {
  focused = false;
  enabled = true;
  focusCalls = 0;
  blurCalls = 0;
  focus(): void {
    this.focused = true;
    this.focusCalls++;
  }
  blur(): void {
    this.focused = false;
    this.blurCalls++;
  }
  isFocusable(): boolean {
    return this.enabled;
  }
}

describe("FocusManager trap stack", () => {
  it("popTrap is a no-op for an absent token (no eviction of other traps)", () => {
    const a = {};
    const b = {};
    FocusManager.pushTrap(a);
    FocusManager.pushTrap(b);
    FocusManager.popTrap({}); // absent: must not remove b
    expect(FocusManager.isTopTrap(b)).toBe(true);
    FocusManager.popTrap(a);
    expect(FocusManager.isTopTrap(b)).toBe(true);
    FocusManager.popTrap(b);
    expect(FocusManager.isTopTrap(b)).toBe(false);
  });

  it("double-pop of the same token leaves the next trap on top", () => {
    const a = {};
    const b = {};
    FocusManager.pushTrap(a);
    FocusManager.pushTrap(b);
    FocusManager.popTrap(a);
    FocusManager.popTrap(a); // second pop: was indexOf -1 -> splice(-1, 1)
    expect(FocusManager.isTopTrap(b)).toBe(true);
    FocusManager.popTrap(b);
  });

  it("pushTrap deduplicates and isTopTrap reports only the last trap", () => {
    const a = {};
    const b = {};
    FocusManager.pushTrap(a);
    FocusManager.pushTrap(a);
    FocusManager.pushTrap(b);
    expect(FocusManager.isTopTrap(a)).toBe(false);
    expect(FocusManager.isTopTrap(b)).toBe(true);
    FocusManager.popTrap(b);
    expect(FocusManager.isTopTrap(a)).toBe(true);
    FocusManager.popTrap(a);
  });
});

describe("FocusManager", () => {
  let env: ReturnType<typeof makeScene>;
  let mgr: FocusManager;

  beforeEach(() => {
    env = makeScene();
    mgr = FocusManager.forScene(env.scene);
  });

  afterEach(() => {
    env.shutdown();
  });

  it("returns the same manager for repeated forScene() calls", () => {
    const second = FocusManager.forScene(env.scene);
    expect(second).toBe(mgr);
  });

  it("setFocus blurs the previous widget and focuses the next", () => {
    const a = new FakeWidget();
    const b = new FakeWidget();
    mgr.register(a);
    mgr.register(b);
    mgr.setFocus(a);
    expect(a.focused).toBe(true);
    mgr.setFocus(b);
    expect(a.focused).toBe(false);
    expect(b.focused).toBe(true);
    expect(mgr.getFocused()).toBe(b);
  });

  it("setFocus skips widgets that report not focusable", () => {
    const a = new FakeWidget();
    a.enabled = false;
    mgr.register(a);
    mgr.setFocus(a);
    expect(a.focused).toBe(false);
    expect(mgr.getFocused()).toBeNull();
  });

  it("focusNext cycles in registration order and wraps", () => {
    const widgets = [new FakeWidget(), new FakeWidget(), new FakeWidget()];
    widgets.forEach((w) => mgr.register(w));
    mgr.focusNext();
    expect(mgr.getFocused()).toBe(widgets[0]);
    mgr.focusNext();
    expect(mgr.getFocused()).toBe(widgets[1]);
    mgr.focusNext();
    expect(mgr.getFocused()).toBe(widgets[2]);
    mgr.focusNext();
    expect(mgr.getFocused()).toBe(widgets[0]);
  });

  it("focusPrev cycles backwards and wraps", () => {
    const widgets = [new FakeWidget(), new FakeWidget(), new FakeWidget()];
    widgets.forEach((w) => mgr.register(w));
    mgr.focusPrev();
    expect(mgr.getFocused()).toBe(widgets[2]);
    mgr.focusPrev();
    expect(mgr.getFocused()).toBe(widgets[1]);
  });

  it("focusNext skips disabled widgets", () => {
    const a = new FakeWidget();
    const b = new FakeWidget();
    const c = new FakeWidget();
    b.enabled = false;
    [a, b, c].forEach((w) => mgr.register(w));
    mgr.focusNext();
    expect(mgr.getFocused()).toBe(a);
    mgr.focusNext();
    expect(mgr.getFocused()).toBe(c);
  });

  it("Tab keydown advances focus and Shift+Tab moves backwards", () => {
    const a = new FakeWidget();
    const b = new FakeWidget();
    mgr.register(a);
    mgr.register(b);
    const makeTab = () =>
      ({
        code: "Tab",
        shiftKey: false,
        preventDefault: vi.fn(),
      }) as unknown as KeyboardEvent;
    env.fireKey(makeTab());
    expect(mgr.getFocused()).toBe(a);
    env.fireKey(makeTab());
    expect(mgr.getFocused()).toBe(b);
    const shiftTab = {
      code: "Tab",
      shiftKey: true,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;
    env.fireKey(shiftTab);
    expect(mgr.getFocused()).toBe(a);
  });

  it("non-Tab keys are ignored", () => {
    const a = new FakeWidget();
    mgr.register(a);
    env.fireKey({
      code: "Enter",
      shiftKey: false,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(mgr.getFocused()).toBeNull();
  });

  it("unregister drops the widget and clears focus if it was focused", () => {
    const a = new FakeWidget();
    mgr.register(a);
    mgr.setFocus(a);
    mgr.unregister(a);
    expect(mgr.getFocused()).toBeNull();
    expect(mgr.getWidgets()).not.toContain(a);
  });

  it("destroy on scene shutdown blurs the focused widget", () => {
    const a = new FakeWidget();
    mgr.register(a);
    mgr.setFocus(a);
    expect(a.focused).toBe(true);
    env.shutdown();
    expect(a.focused).toBe(false);
  });
});

describe("FocusManager suspension", () => {
  let env2: ReturnType<typeof makeScene>;
  let mgr2: FocusManager;
  beforeEach(() => {
    env2 = makeScene();
    mgr2 = FocusManager.forScene(env2.scene);
  });

  it("suspendAll pauses Tab and hides focus; resumeAll restores", () => {
    const a = new FakeWidget();
    const b = new FakeWidget();
    mgr2.register(a);
    mgr2.register(b);
    mgr2.setFocus(a);
    const token = {};
    FocusManager.suspendAll(token);
    expect(a.focused).toBe(false);
    expect(FocusManager.suspended).toBe(true);
    env2.fireKey({
      code: "Tab",
      shiftKey: false,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(mgr2.getFocused()).toBeNull();
    FocusManager.resumeAll(token);
    expect(FocusManager.suspended).toBe(false);
    expect(mgr2.getFocused()).toBe(a);
    expect(a.focused).toBe(true);
  });

  it("suspension is reference-counted by token", () => {
    const t1 = {};
    const t2 = {};
    FocusManager.suspendAll(t1);
    FocusManager.suspendAll(t2);
    FocusManager.resumeAll(t1);
    expect(FocusManager.suspended).toBe(true);
    FocusManager.resumeAll(t2);
    expect(FocusManager.suspended).toBe(false);
  });
});

describe("FocusManager.isKeyAllowed (trap-aware activation)", () => {
  it("allows every widget when nothing is suspended", () => {
    const w = new FakeWidget();
    expect(FocusManager.isKeyAllowed(w)).toBe(true);
  });

  it("denies unassigned widgets while suspended, allows top-trap widgets", () => {
    const top = {};
    const under = {};
    const trapped = new FakeWidget();
    const covered = new FakeWidget();
    const background = new FakeWidget();
    FocusManager.pushTrap(under);
    FocusManager.pushTrap(top);
    FocusManager.suspendAll(under);
    FocusManager.suspendAll(top);
    FocusManager.assignTrap(trapped, top);
    FocusManager.assignTrap(covered, under);
    expect(FocusManager.isKeyAllowed(trapped)).toBe(true);
    expect(FocusManager.isKeyAllowed(covered)).toBe(false);
    expect(FocusManager.isKeyAllowed(background)).toBe(false);
    FocusManager.unassignTrap(trapped);
    expect(FocusManager.isKeyAllowed(trapped)).toBe(false);
    FocusManager.popTrap(top);
    FocusManager.popTrap(under);
    FocusManager.resumeAll(top);
    FocusManager.resumeAll(under);
    expect(FocusManager.isKeyAllowed(trapped)).toBe(true);
  });
});
