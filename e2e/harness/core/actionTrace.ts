import type { Point } from "./pointerGeometry.js";
export type { Point } from "./pointerGeometry.js";

export type PointerTransition = "move" | "down" | "up";

interface ActionFailure {
  readonly name: string;
  readonly message: string;
}

interface ClickActionGeometry {
  readonly kind: "click";
  readonly point: Point;
  readonly transitions: readonly ["move", "down", "up"];
}

interface DragActionGeometry {
  readonly kind: "drag";
  readonly start: Point;
  readonly end: Point;
  readonly transitions: readonly ["move", "down", "move", "up"];
}

interface DoubleClickActionGeometry {
  readonly kind: "doubleClick";
  readonly point: Point;
}

interface RightClickActionGeometry {
  readonly kind: "rightClick";
  readonly point: Point;
}

interface LongPressActionGeometry {
  readonly kind: "longPress";
  readonly point: Point;
  readonly holdMs: number;
}

interface WheelActionGeometry {
  readonly kind: "wheel";
  readonly point: Point;
  readonly deltaX: number;
  readonly deltaY: number;
}

interface PinchActionGeometry {
  readonly kind: "pinch";
  readonly center: Point;
  readonly scale: number;
}

export type ActionGeometry =
  | ClickActionGeometry
  | DragActionGeometry
  | DoubleClickActionGeometry
  | RightClickActionGeometry
  | LongPressActionGeometry
  | WheelActionGeometry
  | PinchActionGeometry;

export type ActionTraceEntry = ActionGeometry &
  (
    | { readonly outcome: "succeeded" }
    | { readonly outcome: "failed"; readonly error: ActionFailure }
  );

const entries: ActionTraceEntry[] = [];

/**
 * Recursively freeze a plain-data value in place. Paired with `structuredClone`
 * so a recorded entry is a caller-independent, deeply immutable snapshot — a new
 * geometry `kind` needs no per-kind freezing branch here.
 */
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
