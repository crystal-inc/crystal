import type { InputAdapterKey } from '../runtime/adapters.ts';
import type { W3cInputSource } from './encoding/w3c.ts';
import type { Point } from './geometry.ts';
export type { Point } from './geometry.ts';

export type PhysicalGestureName =
  | 'movePointer'
  | 'click'
  | 'doubleClick'
  | 'rightClick'
  | 'longPress'
  | 'drag'
  | 'wheel';

export interface ActionFailure {
  readonly name: string;
  readonly message: string;
}

export interface InputActionTraceEntry {
  readonly id: string;
  readonly gesture: PhysicalGestureName | 'sequence';
  readonly transport: InputAdapterKey;
  readonly sources: readonly W3cInputSource[];
  readonly geometry: readonly Point[];
  readonly durationMs: number;
  readonly heldKeys: readonly string[];
  readonly outcome: 'succeeded' | 'failed';
  readonly nativeDispatchLog?: readonly string[];
  readonly error?: ActionFailure;
  readonly cleanupError?: ActionFailure;
}

export interface PinchActionTraceEntry {
  readonly kind: 'pinch';
  readonly center: Point;
  readonly scale: number;
  readonly outcome: 'succeeded' | 'failed';
  readonly error?: ActionFailure;
}

export type ActionTraceEntry = InputActionTraceEntry | PinchActionTraceEntry;

const entries: ActionTraceEntry[] = [];

/** Store a caller-independent, deeply immutable plain-data snapshot. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function actionFailure(error: unknown): ActionFailure {
  let isError = false;
  try {
    isError = error instanceof Error;
  } catch {
    // A hostile Proxy can throw while its prototype chain is inspected.
  }

  if (isError) {
    return Object.freeze({
      name: safeErrorField(error as Error, 'name', 'Error'),
      message: safeErrorField(error as Error, 'message', '[unavailable]'),
    });
  }

  let message = '[unavailable]';
  try {
    message = String(error);
  } catch {
    // Retain the safe fallback.
  }
  return Object.freeze({ name: 'UnknownError', message });
}

function safeErrorField(
  error: Error,
  field: 'name' | 'message',
  fallback: string,
): string {
  try {
    const value = error[field];
    return typeof value === 'string' ? value : fallback;
  } catch {
    return fallback;
  }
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
