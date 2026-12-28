/**
 * Pure scheduling rules for the adviser drawer's 60s auto-close timer.
 *
 * Extracted from AdviserPanel so the timing state machine can be tested
 * without a live Phaser scene. The invariant: while a message is still being
 * typed, its last-character callback owns the countdown; on every other path
 * that leaves the drawer open, a countdown must be armed immediately.
 */
export interface AutoDismissSchedulingInput {
  drawerOpen: boolean;
  /** True while a typewriter timer for the visible message exists. */
  typingInProgress: boolean;
  charIndex: number;
  textLength: number;
}

/** Whether an auto-dismiss countdown should be (re)armed right now. */
export function shouldArmAutoDismiss(
  input: AutoDismissSchedulingInput,
): boolean {
  if (!input.drawerOpen) return false;
  if (input.typingInProgress && input.charIndex < input.textLength) {
    return false;
  }
  return true;
}

/** An empty message would make Phaser's `repeat: -1` timer run forever. */
export function shouldFinishTypewriterImmediately(textLength: number): boolean {
  return textLength === 0;
}
