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
import { createMacOsInputBinding } from "./macosInputBinding.js";
import {
  CapabilityUnavailableError,
  supportsCapability,
  type E2ETarget,
  type HarnessCapability,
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

type InputAdapterCapability = Extract<
  HarnessCapability,
  "pointer" | "keyboard" | "scrollWheel" | "multiTouch"
>;

type InputBindingFactory = (driver: WebdriverIO.Browser) => InputBinding;
type TargetInputAdapters = Partial<
  Readonly<Record<InputAdapterCapability, InputBindingFactory>>
>;

/**
 * Transport registrations are per semantic capability, not per exclusive
 * input mode. That matters for multi-modal devices: adding touch support to a
 * web/desktop target must not replace its mouse pointer or keyboard transport.
 * A future platform adds one explicit row and only the capabilities it really
 * implements; there is no web, Mac2, or touch fallback.
 */
const INPUT_ADAPTERS: Readonly<Record<E2ETarget["id"], TargetInputAdapters>> = {
  "web-chromium-wasm": {
    pointer: createWebInputBinding,
    keyboard: createWebInputBinding,
    scrollWheel: createWebInputBinding,
  },
  "macos-metal": {
    pointer: createMacOsInputBinding,
    keyboard: createMacOsInputBinding,
    scrollWheel: createMacOsInputBinding,
  },
  "ios-simulator": {
    pointer: createTouchInputBinding,
    multiTouch: createTouchInputBinding,
  },
  "android-emulator": {
    pointer: createTouchInputBinding,
    multiTouch: createTouchInputBinding,
  },
};

function createCapabilityInputBinding(
  target: Readonly<E2ETarget>,
): InputBinding {
  const instances = new Map<InputBindingFactory, InputBinding>();

  function resolveAdapter(capability: InputAdapterCapability): InputBinding {
    if (!supportsCapability(target, capability)) {
      throw new CapabilityUnavailableError(capability, target.id);
    }

    const factory = INPUT_ADAPTERS[target.id]?.[capability];
    if (factory === undefined) {
      throw new Error(
        `No input adapter registered for capability ${JSON.stringify(capability)} on target ${JSON.stringify(target.id)}`,
      );
    }

    const existing = instances.get(factory);
    if (existing !== undefined) return existing;

    const instance = factory(browser);
    instances.set(factory, instance);
    return instance;
  }

  // Pointer is the minimum useful Input contract. Resolve it eagerly so a
  // target declaring pointer without wiring its adapter fails at construction,
  // rather than halfway through a scenario.
  const pointer = resolveAdapter("pointer");

  const binding: InputBinding = {
    async perform(source): Promise<void> {
      switch (source.type) {
        case "pointer":
          await pointer.perform(source);
          return;
        case "key":
          await resolveAdapter("keyboard").perform(source);
          return;
        case "wheel":
          await resolveAdapter("scrollWheel").perform(source);
          return;
      }
    },
    async performControlClick(source, elementId): Promise<void> {
      await pointer.performControlClick(source, elementId);
    },
    async pinch(gesture) {
      const adapter = resolveAdapter("multiTouch");
      if (adapter.pinch === undefined) {
        throw new Error(
          `Input adapter for capability "multiTouch" on target ${JSON.stringify(target.id)} does not implement pinch`,
        );
      }
      await adapter.pinch(gesture);
    },
  };

  return Object.freeze(binding);
}

export function createInput(target: Readonly<E2ETarget>): Input {
  const binding = createCapabilityInputBinding(target);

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
      if (!supportsCapability(target, "multiTouch")) {
        throw new CapabilityUnavailableError("multiTouch", target.id);
      }
      const performPinch = binding.pinch;
      if (performPinch === undefined) {
        throw new Error(
          `Input binding for target ${JSON.stringify(target.id)} does not expose pinch`,
        );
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
