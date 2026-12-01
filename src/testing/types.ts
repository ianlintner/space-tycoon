import type { GameState } from "../data/types.ts";
import type {
  WidgetKind,
  WidgetBounds,
} from "../../packages/spacebiz-ui/src/WidgetHooks.ts";

export type LogLevel = "debug" | "info" | "warn" | "error";
export const LOG_LEVELS: readonly LogLevel[] = [
  "debug",
  "info",
  "warn",
  "error",
] as const;

export interface LogEntry {
  ts: number;
  channel: string;
  level: LogLevel;
  message: string;
  data?: unknown;
}

export interface TestIdEntry {
  testId: string;
  label: string;
  kind: WidgetKind;
  scene: string;
  enabled: boolean;
  visible: boolean;
  /** Live Phaser hit-zone in screen coordinates, for pointer-driven QA. */
  bounds?: WidgetBounds;
}

/**
 * Read-only description of a currently open UI layer (modal / dialogue).
 * `key` is the layer key passed to openLayer (e.g. "communication") or a
 * `modal:<testId-prefix>` key for a base package Modal.
 */
export interface ModalLayerInfo {
  scene: string;
  key: string | null;
  texts: string[];
  /** Scene the modal's copy belongs to, when the caller tagged it. */
  targetScene?: string;
}

export interface SceneInfo {
  active: string[];
  modalStack: string[];
}

export interface GameStateSnapshot {
  version: string;
  ts: number;
  scene: SceneInfo;
  seed: number;
  turn: number;
  state: GameState;
}

export interface ClickResult {
  ok: boolean;
  testId: string;
  label: string;
  scene: string;
}

export type SftErrorCode =
  | "unknown-test-id"
  | "widget-disabled"
  | "widget-not-visible"
  | "scene-not-found"
  | "no-game"
  | "invariant-violated"
  | "timeout";

export class SftTestError extends Error {
  readonly code: SftErrorCode;
  readonly testId?: string;
  readonly hint?: string;
  constructor(
    code: SftErrorCode,
    message: string,
    opts?: { testId?: string; hint?: string },
  ) {
    super(message);
    this.name = "SftTestError";
    this.code = code;
    this.testId = opts?.testId;
    this.hint = opts?.hint;
  }
}

export interface InvariantViolation {
  name: string;
  message: string;
  ts: number;
  turn: number;
}
