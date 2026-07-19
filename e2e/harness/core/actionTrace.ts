import type { InputAdapterKey } from "./adapters.js";
import type { SequenceInputSource } from "./inputSequence.js";
import type { Point } from "./pointerGeometry.js";
export type { Point } from "./pointerGeometry.js";

export type PhysicalGestureName =
  | "movePointer"
  | "click"
  | "doubleClick"
  | "rightClick"
  | "longPress"
  | "drag"
  | "wheel";

export interface ActionFailure {
  readonly name: string;
  readonly message: string;
}

export interface InputActionTraceEntry {
  readonly id: string;
  readonly gesture: PhysicalGestureName | "sequence";
  readonly transport: InputAdapterKey;
  readonly sources: readonly SequenceInputSource[];
  readonly geometry: readonly Point[];
  readonly durationMs: number;
  readonly heldKeys: readonly string[];
  readonly outcome: "succeeded" | "failed";
  readonly error?: ActionFailure;
  readonly cleanupError?: ActionFailure;
}

export interface PinchActionTraceEntry {
  readonly kind: "pinch";
  readonly center: Point;
  readonly scale: number;
  readonly outcome: "succeeded" | "failed";
  readonly error?: ActionFailure;
}

export type ActionTraceEntry = InputActionTraceEntry | PinchActionTraceEntry;

const entries: ActionTraceEntry[] = [];

/** Store a caller-independent, deeply immutable plain-data snapshot. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function actionFailure(error: unknown): ActionFailure {
  if (error instanceof Error) {
    return Object.freeze({ name: error.name, message: error.message });
  }

  return Object.freeze({ name: "UnknownError", message: String(error) });
}

export function recordAction(entry: ActionTraceEntry): void {
  entries.push(deepFreeze(structuredClone(entry)));
}

export function readActionTrace(): readonly ActionTraceEntry[] {
  return Object.freeze([...entries]);
}

export function clearActionTrace(): void {
  entries.length = 0;
}
