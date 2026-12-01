import type * as Phaser from "phaser";
import { listOpenUiLayers } from "@spacebiz/ui";
import type { GameStateSnapshot, ModalLayerInfo, SceneInfo } from "./types.ts";
import { gameStore } from "../data/GameStore.ts";
import { widgetRegistry } from "./WidgetRegistry.ts";

const VERSION = "0.1.0";

export function getModalLayers(): ModalLayerInfo[] {
  return [
    ...listOpenUiLayers().map((layer) => ({
      scene: layer.scene,
      key: layer.key,
      texts: [...layer.texts],
      ...(layer.targetScene ? { targetScene: layer.targetScene } : {}),
    })),
    ...widgetRegistry.listOpenModals(),
  ];
}

export function getSceneInfo(game: Phaser.Game | null): SceneInfo {
  if (!game) return { active: [], modalStack: [] };
  const active: string[] = [];
  for (const scene of game.scene.getScenes(true)) {
    active.push(scene.scene.key);
  }
  return {
    active,
    modalStack: getModalLayers().map((layer) => layer.key ?? "(anonymous)"),
  };
}

export function snapshot(game: Phaser.Game | null): GameStateSnapshot {
  const state = gameStore.getState();
  return {
    version: VERSION,
    ts: Date.now(),
    scene: getSceneInfo(game),
    seed: state.seed,
    turn: state.turn,
    state: JSON.parse(JSON.stringify(state)) as typeof state,
  };
}

export const SNAPSHOT_VERSION = VERSION;
