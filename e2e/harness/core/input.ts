import { browser } from "@wdio/globals";

import {
  actionFailure,
  recordAction,
  type ActionGeometry,
  type Point,
} from "./actionTrace.js";
import { elementBounds } from "./element.js";
import {
  clickGesture,
  dragGesture,
  doubleClickGesture,
  longPressGesture,
  rightClickGesture,
  LONG_PRESS_HOLD_MS,
} from "./gesture.js";
import type { Keyboard } from "./keyboard.js";
import { createKeyboard } from "./keyboard.js";
import { createNativeInputBinding } from "./nativeInputBinding.js";
import { CapabilityUnavailableError, type E2ETarget } from "./target.js";
import { createTouchInputBinding } from "./touch.js";
import { wheelSource } from "./wheel.js";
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

export interface PointerInput {
  clickControl(element: WebdriverIO.Element): Promise<void>;
  clickBounds(bounds: Rect, relative?: RelativePoint): Promise<void>;
  doubleClick(bounds: Rect, relative?: RelativePoint): Promise<void>;
  rightClick(bounds: Rect, relative?: RelativePoint): Promise<void>;
  longPress(bounds: Rect, relative?: RelativePoint): Promise<void>;
  dragBoundsBy(bounds: Rect, delta: Point): Promise<void>;
  wheel(
    bounds: Rect,
    deltaX: number,
    deltaY: number,
    relative?: RelativePoint,
  ): Promise<void>;
  pinch(bounds: Rect, scale?: number): Promise<void>;
}

export interface Input extends PointerInput {
  readonly keyboard: Keyboard;
}

export function createInput(target: Readonly<E2ETarget>): Input {
  // Binding is selected by INPUT modality first, then host: a touch target
  // (mobile) binds the same semantic gestures to a touch pointer, while
  // mouse-keyboard targets split by host (web BiDi vs native Mac2). The Input
  // surface handed back is identical either way, so scenarios never branch.
  const binding =
    target.input === "touch"
      ? createTouchInputBinding(browser)
      : target.host === "web"
        ? createWebInputBinding(browser)
        : createNativeInputBinding(browser);

  return Object.freeze({
    keyboard: createKeyboard(binding),
    async clickControl(element: WebdriverIO.Element): Promise<void> {
      const point = pointInBounds(await elementBounds(element));
      await performWithTrace(
        { kind: "click", point, transitions: ["move", "down", "up"] },
        () =>
          binding.performControlClick(clickGesture(point), element.elementId),
      );
    },
    async clickBounds(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      await performWithTrace(
        { kind: "click", point, transitions: ["move", "down", "up"] },
        () => binding.perform(clickGesture(point)),
      );
    },
    async doubleClick(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      await performWithTrace({ kind: "doubleClick", point }, () =>
        binding.perform(doubleClickGesture(point)),
      );
    },
    async rightClick(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      await performWithTrace({ kind: "rightClick", point }, () =>
        binding.perform(rightClickGesture(point)),
      );
    },
    async longPress(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      await performWithTrace(
        { kind: "longPress", point, holdMs: LONG_PRESS_HOLD_MS },
        () => binding.perform(longPressGesture(point)),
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

      await performWithTrace(
        {
          kind: "drag",
          start,
          end,
          transitions: ["move", "down", "move", "up"],
        },
        () => binding.perform(dragGesture(start, end)),
      );
    },
    async wheel(
      bounds: Rect,
      deltaX: number,
      deltaY: number,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      if (!allFinite([deltaX, deltaY])) {
        throw new Error("Pointer wheel requires finite deltas");
      }
      const point = pointInBounds(bounds, relative);
      await performWithTrace({ kind: "wheel", point, deltaX, deltaY }, () =>
        binding.perform(wheelSource(point, deltaX, deltaY)),
      );
    },
    async pinch(bounds: Rect, scale: number = 0.5): Promise<void> {
      const pinch = binding.pinch;
      if (pinch === undefined) {
        throw new CapabilityUnavailableError("multiTouch", target.id);
      }
      if (!(scale > 0)) {
        throw new Error("Pinch scale must be positive");
      }
      await pinch({ center: pointInBounds(bounds), scale });
    },
  });
}
