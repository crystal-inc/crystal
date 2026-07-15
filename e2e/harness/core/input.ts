import { browser } from "@wdio/globals";

import {
  actionFailure,
  recordAction,
  type ActionGeometry,
  type Point,
} from "./actionTrace.js";

export type { Point } from "./actionTrace.js";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RelativePoint {
  readonly x: number;
  readonly y: number;
}

const CENTER: Readonly<RelativePoint> = Object.freeze({ x: 0.5, y: 0.5 });

function allFinite(values: readonly number[]): boolean {
  return values.every(Number.isFinite);
}

function assertViewportPoint(point: Point): void {
  if (point.x < 0 || point.y < 0) {
    throw new Error(
      `Pointer point must use non-negative viewport coordinates; received (${point.x}, ${point.y})`,
    );
  }
}

export function pointInBounds(
  bounds: Rect,
  relative: RelativePoint = CENTER,
): Point {
  if (!allFinite([bounds.x, bounds.y, bounds.width, bounds.height])) {
    throw new Error("Pointer target requires finite bounds");
  }
  if (bounds.width <= 0 || bounds.height <= 0) {
    throw new Error("Pointer target requires positive width and height");
  }
  if (!allFinite([relative.x, relative.y])) {
    throw new Error("Relative pointer point must be finite");
  }
  if (relative.x < 0 || relative.x > 1 || relative.y < 0 || relative.y > 1) {
    throw new Error("Relative pointer coordinates must be between 0 and 1");
  }

  const point = {
    x: Math.round(bounds.x + bounds.width * relative.x),
    y: Math.round(bounds.y + bounds.height * relative.y),
  };
  assertViewportPoint(point);
  return point;
}

async function performWithTrace(
  geometry: ActionGeometry,
  action: { perform(): Promise<void> },
): Promise<void> {
  try {
    await action.perform();
    recordAction({ ...geometry, outcome: "succeeded" });
  } catch (error: unknown) {
    recordAction({
      ...geometry,
      outcome: "failed",
      error: actionFailure(error),
    });
    throw error;
  }
}

export async function clickBounds(
  bounds: Rect,
  relative: RelativePoint = CENTER,
): Promise<void> {
  const point = pointInBounds(bounds, relative);
  const geometry = {
    kind: "click",
    point,
    transitions: ["move", "down", "up"],
  } as const satisfies ActionGeometry;
  const action = browser
    .action("pointer", { parameters: { pointerType: "mouse" } })
    .move({ origin: "viewport", x: point.x, y: point.y, duration: 0 })
    .down({ button: 0 })
    .up({ button: 0 });

  await performWithTrace(geometry, action);
}

export async function dragBoundsBy(bounds: Rect, delta: Point): Promise<void> {
  if (!allFinite([delta.x, delta.y])) {
    throw new Error("Pointer drag requires a finite delta");
  }

  const start = pointInBounds(bounds);
  const end = {
    x: Math.round(start.x + delta.x),
    y: Math.round(start.y + delta.y),
  };
  assertViewportPoint(end);

  const geometry = {
    kind: "drag",
    start,
    end,
    transitions: ["move", "down", "move", "up"],
  } as const satisfies ActionGeometry;
  const action = browser
    .action("pointer", { parameters: { pointerType: "mouse" } })
    .move({ origin: "viewport", x: start.x, y: start.y, duration: 0 })
    .down({ button: 0 })
    .move({ origin: "viewport", x: end.x, y: end.y, duration: 300 })
    .up({ button: 0 });

  await performWithTrace(geometry, action);
}
