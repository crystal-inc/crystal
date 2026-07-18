import { browser } from "@wdio/globals";

import {
  actionFailure,
  recordAction,
  type ActionGeometry,
} from "./actionTrace.js";
import {
  inputAdapterKey,
  type InputAdapterCapability,
  type InputAdapterKey,
} from "./adapters.js";
import { elementBounds } from "./element.js";
import {
  clickGesture,
  dragGesture,
  doubleClickGesture,
  longPressGesture,
  rightClickGesture,
} from "./gesture.js";
import type { InputBinding } from "./inputBinding.js";
import type {
  InputSequence,
  PointerSequenceInputSource,
} from "./inputSequence.js";
import { viewportPoint } from "./inputSequence.js";
import type { Keyboard } from "./keyboard.js";
import { createKeyboard } from "./keyboard.js";
import { createMacOsInputBinding } from "./macosInputBinding.js";
import { LONG_PRESS_HOLD_MS } from "./motionProfile.js";
import {
  assertViewportPoint,
  CENTER,
  pointInBounds,
  type Point,
  type Rect,
  type RelativePoint,
} from "./pointerGeometry.js";
import {
  CapabilityUnavailableError,
  supportsCapability,
  type E2ETarget,
} from "./target.js";
import { createTouchInputBinding } from "./touch.js";
import { wheelSource } from "./wheel.js";
import { createWebInputBinding } from "./webInputBinding.js";

export {
  CENTER,
  pointInBounds,
  type BoundsTarget,
  type Point,
  type Rect,
  type RelativePoint,
} from "./pointerGeometry.js";
export { viewportPoint, type ViewportPoint } from "./inputSequence.js";

function allFinite(values: readonly number[]): boolean {
  return values.every(Number.isFinite);
}

function requireSinglePointerSource(
  sequence: InputSequence,
): PointerSequenceInputSource {
  const [source] = sequence.sources;
  if (sequence.sources.length !== 1 || source?.type !== "pointer") {
    throw new Error(
      "Single-pointer input fallback requires exactly one pointer source",
    );
  }
  return source;
}

export async function performSinglePointerSequence(
  binding: InputBinding,
  sequence: InputSequence,
): Promise<void> {
  await binding.perform(requireSinglePointerSource(sequence));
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
 * Transport registrations are per semantic capability, not per exclusive
 * input mode. That matters for multi-modal devices: adding touch support to a
 * web/desktop target must not replace its mouse pointer or keyboard transport.
 * `adapters.ts` decides which key every target/capability receives; this
 * focused module only maps those keys to implementations.
 */
const INPUT_BINDINGS: Readonly<Record<InputAdapterKey, InputBindingFactory>> = {
  "web-bidi": createWebInputBinding,
  "macos-w3c": createMacOsInputBinding,
  "appium-touch": createTouchInputBinding,
};

function createCapabilityInputBinding(
  target: Readonly<E2ETarget>,
): InputBinding {
  const instances = new Map<InputBindingFactory, InputBinding>();

  function resolveAdapter(capability: InputAdapterCapability): InputBinding {
    const factory = INPUT_BINDINGS[inputAdapterKey(target, capability)];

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
          binding.performControlClick(
            requireSinglePointerSource(clickGesture(point)),
            element.elementId,
          ),
      );
    },
    async clickBounds(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      await performWithTrace(
        { kind: "click", point, transitions: ["move", "down", "up"] },
        () => performSinglePointerSequence(binding, clickGesture(point)),
      );
    },
    async doubleClick(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      await performWithTrace({ kind: "doubleClick", point }, () =>
        performSinglePointerSequence(binding, doubleClickGesture(point)),
      );
    },
    async rightClick(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      await performWithTrace({ kind: "rightClick", point }, () =>
        performSinglePointerSequence(binding, rightClickGesture(point)),
      );
    },
    async longPress(
      bounds: Rect,
      relative: RelativePoint = CENTER,
    ): Promise<void> {
      const point = pointInBounds(bounds, relative);
      await performWithTrace(
        { kind: "longPress", point, holdMs: LONG_PRESS_HOLD_MS },
        () => performSinglePointerSequence(binding, longPressGesture(point)),
      );
    },
    async dragBoundsBy(bounds: Rect, delta: Point): Promise<void> {
      if (!allFinite([delta.x, delta.y])) {
        throw new Error("Pointer drag requires a finite delta");
      }

      const start = pointInBounds(bounds);
      const end = viewportPoint(
        Math.round(start.x + delta.x),
        Math.round(start.y + delta.y),
      );
      assertViewportPoint(end);

      await performWithTrace(
        {
          kind: "drag",
          start,
          end,
          transitions: ["move", "down", "move", "up"],
        },
        () => performSinglePointerSequence(binding, dragGesture(start, end)),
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
