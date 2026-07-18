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
import type { InputBinding } from "./inputBinding.js";
import type { Keyboard } from "./keyboard.js";
import { createKeyboard } from "./keyboard.js";
import { createNativeInputBinding } from "./nativeInputBinding.js";
import {
  CapabilityUnavailableError,
  supportsCapability,
  type E2ETarget,
} from "./target.js";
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

type InputBindingFactory = (driver: WebdriverIO.Browser) => InputBinding;

/**
 * Native (non-touch) input bindings keyed by os. A mouse-keyboard target
 * resolves its transport here — web BiDi vs macOS Mac2. It is deliberately
 * `Partial`: touch targets (ios/android) never reach it (see `resolveInputBinding`),
 * and a future desktop os (Windows/Linux) is a pure ADDITIVE registration — add
 * a row here, never edit a branch. An unregistered os fails LOUD rather than
 * silently defaulting to Mac2.
 *
 * INTENTIONALLY `Partial` (unlike the compile-total `LOCATOR_STRATEGIES` in
 * `element.ts`, which every os must have): a touch-only os legitimately has NO
 * native mouse-keyboard binding, so the missing rows are correct, not gaps. The
 * contract is enforced at RUNTIME instead — `resolveInputBinding` throws naming
 * the os when a non-touch target lands on an unregistered row.
 */
const NATIVE_INPUT_BINDINGS: Partial<
  Record<E2ETarget["os"], InputBindingFactory>
> = {
  web: createWebInputBinding,
  macos: createNativeInputBinding,
};

function resolveInputBinding(target: Readonly<E2ETarget>): InputBinding {
  // Binding is selected by INPUT modality FIRST: a touch target (mobile) binds
  // the same semantic gestures to a touch pointer. Only non-touch targets fall
  // through to the per-os native binding registry. The Input surface handed
  // back is identical either way, so scenarios never branch.
  if (supportsCapability(target, "touch")) {
    return createTouchInputBinding(browser, target.id);
  }

  const factory = NATIVE_INPUT_BINDINGS[target.os];
  if (factory === undefined) {
    throw new Error(
      `No non-touch input binding registered for os ${JSON.stringify(target.os)} (target ${JSON.stringify(target.id)})`,
    );
  }
  return factory(browser);
}

export function createInput(target: Readonly<E2ETarget>): Input {
  const binding = resolveInputBinding(target);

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
      const performPinch = binding.pinch;
      if (performPinch === undefined) {
        throw new CapabilityUnavailableError("multiTouch", target.id);
      }
      if (!(scale > 0)) {
        throw new Error("Pinch scale must be positive");
      }
      const center = pointInBounds(bounds);
      await performWithTrace({ kind: "pinch", center, scale }, () =>
        performPinch({ center, scale }),
      );
    },
  });
}
