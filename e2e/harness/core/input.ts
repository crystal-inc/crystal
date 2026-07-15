import { browser } from "@wdio/globals";

import {
  actionFailure,
  recordAction,
  type ActionGeometry,
  type Point,
} from "./actionTrace.js";
import { elementBounds } from "./element.js";
import type { Keyboard } from "./keyboard.js";
import { createKeyboard } from "./keyboard.js";
import type {
  PointerInputSource,
  PointerStep,
} from "./inputBinding.js";
import { createNativeInputBinding } from "./nativeInputBinding.js";
import type { E2ETarget } from "./target.js";
import { createWebInputBinding } from "./webInputBinding.js";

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
  perform: () => Promise<void>,
): Promise<void> {
  try {
    await perform();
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

function clickAction(point: Point): Readonly<{
  geometry: ActionGeometry;
  source: PointerInputSource;
}> {
  return Object.freeze({
    geometry: {
      kind: "click",
      point,
      transitions: ["move", "down", "up"],
    },
    source: {
      type: "pointer",
      id: "glaze-mouse",
      parameters: { pointerType: "mouse" },
      actions: [
        {
          type: "pointerMove",
          origin: "viewport",
          x: point.x,
          y: point.y,
          duration: 0,
        },
        { type: "pointerDown", button: 0 },
        { type: "pointerUp", button: 0 },
      ],
    },
  });
}

export interface PointerInput {
  clickControl(element: WebdriverIO.Element): Promise<void>;
  clickBounds(bounds: Rect, relative?: RelativePoint): Promise<void>;
  dragBoundsBy(bounds: Rect, delta: Point): Promise<void>;
}

export interface Input extends PointerInput {
  readonly keyboard: Keyboard;
}

export function createInput(target: Readonly<E2ETarget>): Input {
  const binding =
    target.host === "web"
      ? createWebInputBinding(browser)
      : createNativeInputBinding(browser);

  return Object.freeze({
    keyboard: createKeyboard(binding),
    async clickControl(element: WebdriverIO.Element): Promise<void> {
      const point = pointInBounds(await elementBounds(element));
      const action = clickAction(point);
      await performWithTrace(action.geometry, () =>
        binding.performControlClick(action.source, element.elementId),
      );
    },
    async clickBounds(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      const action = clickAction(point);
      await performWithTrace(action.geometry, () =>
        binding.perform(action.source),
      );
    },
    async dragBoundsBy(bounds: Rect, delta: Point): Promise<void> {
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
      const steps = [
        {
          type: "pointerMove",
          origin: "viewport",
          x: start.x,
          y: start.y,
          duration: 0,
        },
        { type: "pointerDown", button: 0 },
        {
          type: "pointerMove",
          origin: "viewport",
          x: end.x,
          y: end.y,
          duration: 300,
        },
        { type: "pointerUp", button: 0 },
      ] as const satisfies readonly PointerStep[];

      await performWithTrace(geometry, () =>
        binding.perform({
          type: "pointer",
          id: "glaze-mouse",
          parameters: { pointerType: "mouse" },
          actions: steps,
        }),
      );
    },
  });
}
