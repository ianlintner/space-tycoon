import type { ModalLayerInfo } from "./types.ts";

/**
 * Pollable predicate for e2e waits: a tutorial dialogue opens on Phaser's
 * game clock, which can lag wall-clock time under CI load. Never use a fixed
 * `waitForTimeout` for these dialogs.
 */
export function hasModalTargeting(
  layers: readonly ModalLayerInfo[],
  targetScene: string,
): boolean {
  return layers.some((layer) => layer.targetScene === targetScene);
}

/**
 * QA guard for pointer-driven modal tests: at most one dialog may be open,
 * and any dialog tagged with a target scene must belong to a scene that is
 * currently active. `expectedTargetScene` makes the check fail loudly when the
 * expected tutorial dialog is missing, so a wrong key/copy can never turn the
 * context assertion into a silent no-op.
 */
export function assertModalContext(
  layers: readonly ModalLayerInfo[],
  activeScenes: readonly string[],
  expectedTargetScene?: string,
): void {
  if (layers.length > 1) {
    throw new Error(
      `expected at most 1 modal layer, saw ${layers.length}: ${JSON.stringify(layers)}`,
    );
  }

  const tagged = layers.filter((layer) => layer.targetScene);
  if (
    expectedTargetScene &&
    !tagged.some((l) => l.targetScene === expectedTargetScene)
  ) {
    throw new Error(
      `expected modal targeting ${expectedTargetScene}; saw ${JSON.stringify(layers)}`,
    );
  }

  for (const layer of tagged) {
    if (!activeScenes.includes(layer.targetScene!)) {
      throw new Error(
        `modal targets ${layer.targetScene} but active scenes are ${JSON.stringify(activeScenes)}; texts ${JSON.stringify(layer.texts)}`,
      );
    }
  }
}
