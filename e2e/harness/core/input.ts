import { browser } from "@wdio/globals";

import {
  actionFailure,
  recordAction,
  type ActionGeometry,
} from "./actionTrace.js";
import { inputAdapterKey, type InputAdapterKey } from "./adapters.js";
import { createControlActivation } from "./controlActivation.js";
import {
  dragAndCancelGesture,
  dragByGesture,
  dragGesture,
  dragThroughGesture,
  doubleClickGesture,
  longPressGesture,
  movePointerGesture,
  rightClickGesture,
  wheelGesture,
  clickGesture,
  type BoundsDragOptions,
  type ClickOptions,
  type GestureOptions,
  type WheelOptions,
} from "./gesture.js";
import type { InputBinding } from "./inputBinding.js";
import {
  createInputComposer,
  type InputComposer,
  type InputSequenceExecutor,
} from "./inputComposer.js";
import type {
  InputSequence,
  PointerSequenceInputSource,
} from "./inputSequence.js";
import { viewportPoint } from "./inputSequence.js";
import { createInputSequenceTransport } from "./inputTransport.js";
import type { Keyboard } from "./keyboard.js";
import { createKeyboard } from "./keyboard.js";
import { LONG_PRESS_HOLD_MS } from "./motionProfile.js";
import {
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

export {
  CENTER,
  pointInBounds,
  type BoundsTarget,
  type Point,
  type Rect,
  type RelativePoint,
} from "./pointerGeometry.js";
export { viewportPoint, type ViewportPoint } from "./inputSequence.js";
export type {
  BoundsDragOptions,
  ClickOptions,
  GestureOptions,
  WheelOptions,
} from "./gesture.js";
export type { InputComposer } from "./inputComposer.js";

export type DragDestination =
  | Readonly<{ to: RelativePoint; by?: never }>
  | Readonly<{ by: Point; to?: never }>;

export class InputUnavailableError extends Error {
  readonly adapterKey: InputAdapterKey;
  readonly sequenceId: string;

  constructor(
    adapterKey: InputAdapterKey,
    sequenceId: string,
    cause?: unknown,
  ) {
    super(
      `Input sequence ${JSON.stringify(sequenceId)} is unavailable through adapter ${JSON.stringify(adapterKey)}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = "InputUnavailableError";
    this.adapterKey = adapterKey;
    this.sequenceId = sequenceId;
  }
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
  movePointerTo(bounds: Rect, at?: RelativePoint): Promise<void>;
  clickBounds(bounds: Rect, options?: ClickOptions): Promise<void>;
  doubleClick(bounds: Rect, options?: ClickOptions): Promise<void>;
  rightClick(bounds: Rect, options?: ClickOptions): Promise<void>;
  longPress(bounds: Rect, options?: ClickOptions): Promise<void>;
  dragBounds(options: BoundsDragOptions): Promise<void>;
  dragBoundsBy(
    bounds: Rect,
    delta: Point,
    options?: GestureOptions,
  ): Promise<void>;
  dragBoundsThrough(
    bounds: Rect,
    points: readonly RelativePoint[],
    options?: GestureOptions,
  ): Promise<void>;
  dragBoundsAndCancel(
    bounds: Rect,
    destination: DragDestination,
    options?: GestureOptions,
  ): Promise<void>;
  wheel(bounds: Rect, options: WheelOptions): Promise<void>;
  pinch(bounds: Rect, scale?: number): Promise<void>;
  sequence(): InputComposer;
}

export interface Input extends PointerInput {
  readonly keyboard: Keyboard;
}

type NamedExecutorFactory = (options: {
  readonly adapterKey: InputAdapterKey;
  readonly executeSequence: InputSequenceExecutor;
  readonly binding?: InputBinding;
}) => InputSequenceExecutor;

const NAMED_EXECUTOR_POLICIES = Object.freeze({
  "web-bidi": ({ executeSequence }) => executeSequence,
  "macos-w3c": ({ executeSequence }) => executeSequence,
  "appium-touch":
    ({ adapterKey, binding }) =>
    async (sequence) => {
      if (binding === undefined) {
        throw new Error("appium-touch named input requires its input binding");
      }
      try {
        await performSinglePointerSequence(binding, sequence);
      } catch (error: unknown) {
        if (
          sequence.sources.length !== 1 ||
          sequence.sources[0]?.type !== "pointer"
        ) {
          throw new InputUnavailableError(adapterKey, sequence.id, error);
        }
        throw error;
      }
    },
} satisfies Record<InputAdapterKey, NamedExecutorFactory>);

function destinationPoint(bounds: Rect, destination: DragDestination) {
  const start = pointInBounds(bounds);
  if ("to" in destination) return pointInBounds(bounds, destination.to);
  return viewportPoint(
    Math.round(start.x + destination.by.x),
    Math.round(start.y + destination.by.y),
  );
}

export function createInput(target: Readonly<E2ETarget>): Input {
  const pointerAdapterKey = inputAdapterKey(target, "pointer");
  const touchBinding =
    pointerAdapterKey === "appium-touch"
      ? createTouchInputBinding(browser)
      : undefined;
  const transports = new Map<
    string,
    ReturnType<typeof createInputSequenceTransport>
  >();

  const executeSequence: InputSequenceExecutor = async (sequence) => {
    const capabilityKey = sequence.requiredCapabilities.join("\u0000");
    let transport = transports.get(capabilityKey);
    if (transport === undefined) {
      try {
        transport = createInputSequenceTransport(target, sequence, browser);
      } catch (error: unknown) {
        throw new InputUnavailableError(pointerAdapterKey, sequence.id, error);
      }
      transports.set(capabilityKey, transport);
    }
    await transport.perform(sequence);
  };

  const executeNamed = NAMED_EXECUTOR_POLICIES[pointerAdapterKey]({
    adapterKey: pointerAdapterKey,
    executeSequence,
    ...(touchBinding === undefined ? {} : { binding: touchBinding }),
  });
  const controlActivation = createControlActivation(pointerAdapterKey, {
    driver: browser,
    executeSequence,
    ...(touchBinding === undefined ? {} : { touchBinding }),
  });

  return Object.freeze({
    keyboard: createKeyboard(executeSequence),
    async clickControl(element: WebdriverIO.Element): Promise<void> {
      const activation = await controlActivation.prepare(element);
      await performWithTrace(
        {
          kind: "click",
          point: activation.point,
          transitions: ["move", "down", "up"],
        },
        activation.activate,
      );
    },
    async movePointerTo(
      bounds: Rect,
      at: RelativePoint = CENTER,
    ): Promise<void> {
      await executeNamed(movePointerGesture(pointInBounds(bounds, at)));
    },
    async clickBounds(bounds: Rect, options: ClickOptions = {}): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await performWithTrace(
        { kind: "click", point, transitions: ["move", "down", "up"] },
        () => executeNamed(clickGesture(point, options)),
      );
    },
    async doubleClick(bounds: Rect, options: ClickOptions = {}): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await performWithTrace({ kind: "doubleClick", point }, () =>
        executeNamed(doubleClickGesture(point, options)),
      );
    },
    async rightClick(bounds: Rect, options: ClickOptions = {}): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await performWithTrace({ kind: "rightClick", point }, () =>
        executeNamed(rightClickGesture(point, options)),
      );
    },
    async longPress(bounds: Rect, options: ClickOptions = {}): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await performWithTrace(
        { kind: "longPress", point, holdMs: LONG_PRESS_HOLD_MS },
        () => executeNamed(longPressGesture(point, options)),
      );
    },
    async dragBounds(options: BoundsDragOptions): Promise<void> {
      const start = pointInBounds(options.bounds, options.from);
      const end = pointInBounds(options.bounds, options.to);
      await performWithTrace(
        {
          kind: "drag",
          start,
          end,
          transitions: ["move", "down", "move", "up"],
        },
        () => executeNamed(dragGesture(start, end, options)),
      );
    },
    async dragBoundsBy(
      bounds: Rect,
      delta: Point,
      options: GestureOptions = {},
    ): Promise<void> {
      const start = pointInBounds(bounds);
      const sequence = dragByGesture(start, delta, options);
      const pointer = sequence.sources.find(
        (source) => source.type === "pointer",
      );
      const finalMove = pointer?.actions.findLast(
        (action) => action.type === "pointerMove",
      );
      if (finalMove?.type !== "pointerMove") {
        throw new Error("Drag sequence is missing its destination");
      }
      const end = viewportPoint(finalMove.x, finalMove.y);
      await performWithTrace(
        {
          kind: "drag",
          start,
          end,
          transitions: ["move", "down", "move", "up"],
        },
        () => executeNamed(sequence),
      );
    },
    async dragBoundsThrough(
      bounds: Rect,
      points: readonly RelativePoint[],
      options: GestureOptions = {},
    ): Promise<void> {
      const viewportPoints = points.map((point) =>
        pointInBounds(bounds, point),
      );
      const start = viewportPoints[0];
      const end = viewportPoints.at(-1);
      if (start === undefined || end === undefined) {
        throw new Error("Drag through requires at least two points");
      }
      await performWithTrace(
        {
          kind: "drag",
          start,
          end,
          transitions: ["move", "down", "move", "up"],
        },
        () => executeNamed(dragThroughGesture(viewportPoints, options)),
      );
    },
    async dragBoundsAndCancel(
      bounds: Rect,
      destination: DragDestination,
      options: GestureOptions = {},
    ): Promise<void> {
      const start = pointInBounds(bounds);
      const end = destinationPoint(bounds, destination);
      await performWithTrace(
        {
          kind: "drag",
          start,
          end,
          transitions: ["move", "down", "move", "up"],
        },
        () => executeNamed(dragAndCancelGesture(start, end, options)),
      );
    },
    async wheel(bounds: Rect, options: WheelOptions): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      const deltaX = options.deltaX ?? 0;
      const deltaY = options.deltaY ?? 0;
      await performWithTrace({ kind: "wheel", point, deltaX, deltaY }, () =>
        executeNamed(wheelGesture(point, options)),
      );
    },
    async pinch(bounds: Rect, scale: number = 0.5): Promise<void> {
      if (!supportsCapability(target, "multiTouch")) {
        throw new CapabilityUnavailableError("multiTouch", target.id);
      }
      const bindingKey = inputAdapterKey(target, "multiTouch");
      const binding =
        bindingKey === pointerAdapterKey && touchBinding !== undefined
          ? touchBinding
          : bindingKey === "appium-touch"
            ? createTouchInputBinding(browser)
            : undefined;
      const performPinch = binding?.pinch;
      if (performPinch === undefined) {
        throw new Error(
          `Input adapter ${JSON.stringify(bindingKey)} does not expose pinch`,
        );
      }
      if (!(scale > 0)) throw new Error("Pinch scale must be positive");
      const center = pointInBounds(bounds);
      await performWithTrace({ kind: "pinch", center, scale }, () =>
        performPinch({ center, scale }),
      );
    },
    sequence(): InputComposer {
      return createInputComposer(executeSequence);
    },
  });
}
