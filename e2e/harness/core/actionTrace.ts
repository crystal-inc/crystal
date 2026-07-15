export interface Point {
  readonly x: number;
  readonly y: number;
}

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

export type ActionGeometry = ClickActionGeometry | DragActionGeometry;

export type ActionTraceEntry = ActionGeometry &
  (
    | { readonly outcome: "succeeded" }
    | { readonly outcome: "failed"; readonly error: ActionFailure }
  );

const entries: ActionTraceEntry[] = [];
const CLICK_TRANSITIONS = Object.freeze(["move", "down", "up"] as const);
const DRAG_TRANSITIONS = Object.freeze(["move", "down", "move", "up"] as const);

function freezePoint(point: Point): Readonly<Point> {
  return Object.freeze({ ...point });
}

function freezeFailure(error: ActionFailure): Readonly<ActionFailure> {
  return Object.freeze({ name: error.name, message: error.message });
}

function freezeEntry(entry: ActionTraceEntry): ActionTraceEntry {
  const snapshot =
    entry.outcome === "failed"
      ? { ...entry, error: freezeFailure(entry.error) }
      : entry;

  if (snapshot.kind === "click") {
    const geometry = {
      ...snapshot,
      point: freezePoint(snapshot.point),
      transitions: CLICK_TRANSITIONS,
    };
    return Object.freeze(geometry);
  }

  const geometry = {
    ...snapshot,
    start: freezePoint(snapshot.start),
    end: freezePoint(snapshot.end),
    transitions: DRAG_TRANSITIONS,
  };
  return Object.freeze(geometry);
}

export function actionFailure(error: unknown): ActionFailure {
  if (error instanceof Error) {
    return Object.freeze({ name: error.name, message: error.message });
  }

  return Object.freeze({ name: "UnknownError", message: String(error) });
}

export function recordAction(entry: ActionTraceEntry): void {
  entries.push(freezeEntry(entry));
}

export function readActionTrace(): readonly ActionTraceEntry[] {
  return Object.freeze([...entries]);
}

export function clearActionTrace(): void {
  entries.length = 0;
}
