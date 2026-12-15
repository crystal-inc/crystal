import { browser } from '@wdio/globals';

import { NATIVE_E2E_PROFILE } from '../../../config/nativeE2EArtifact.ts';

import { actionFailure, recordAction } from './actionTrace.ts';
import { inputAdapterKey, type InputAdapterKey } from '../runtime/adapters.ts';
import {
  createControlActivation,
  type ControlActivationOptions,
  type ControlElement,
} from './controlActivation.ts';
import {
  beginDragByGesture,
  beginHoverGesture,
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
} from './gesture.ts';
import type { InputBinding } from './binding.ts';
import {
  createInputComposer,
  type InputComposer,
  type InputProgramExecutor,
} from './composer.ts';
import {
  encodeW3cInputProgram,
  type W3cPointerInputSource,
} from './encoding/w3c.ts';
import {
  requiredCapabilities,
  type HeldKey,
  viewportPoint,
  type InputProgram,
} from './program.ts';
import {
  beginInputProgram,
  createInputProgramTransport,
  performInputProgram,
} from './transport/transport.ts';
import type { Keyboard } from './keyboard.ts';
import { createKeyboard } from './keyboard.ts';
import {
  CENTER,
  pointInBounds,
  type Point,
  type Rect,
  type RelativePoint,
} from './geometry.ts';
import {
  CapabilityUnavailableError,
  supportsCapability,
  type E2ETarget,
} from '../runtime/target.ts';
import { createTouchInputBinding } from './touch.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import { releaseAllInputActions } from './transport/lifecycle.ts';

export {
  CENTER,
  pointInBounds,
  type BoundsTarget,
  type Point,
  type Rect,
  type RelativePoint,
} from './geometry.ts';
export { viewportPoint, type ViewportPoint } from './program.ts';
export type {
  BoundsDragOptions,
  ClickOptions,
  GestureOptions,
  WheelOptions,
} from './gesture.ts';
export type { InputComposer } from './composer.ts';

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
    this.name = 'InputUnavailableError';
    this.adapterKey = adapterKey;
    this.sequenceId = sequenceId;
  }
}

function requireSinglePointerSource(
  program: InputProgram,
): W3cPointerInputSource {
  const sources = encodeW3cInputProgram(program);
  const [source] = sources;
  if (sources.length !== 1 || source?.type !== 'pointer') {
    throw new Error(
      'Single-pointer input fallback requires exactly one pointer source',
    );
  }
  return source;
}

export async function performSinglePointerProgram(
  binding: InputBinding,
  program: InputProgram,
): Promise<void> {
  await binding.perform(requireSinglePointerSource(program));
}

async function performPinchWithTrace(
  center: Point,
  scale: number,
  perform: () => Promise<void>,
): Promise<void> {
  try {
    await perform();
    recordAction({ kind: 'pinch', center, scale, outcome: 'succeeded' });
  } catch (error: unknown) {
    try {
      recordAction({
        kind: 'pinch',
        center,
        scale,
        outcome: 'failed',
        error: actionFailure(error),
      });
    } catch {
      // Failure diagnostics must never replace the primary input error.
    }
    throw error;
  }
}

export interface PointerInput {
  clickControl(
    element: ControlElement,
    options?: ControlActivationOptions,
  ): Promise<void>;
  /**
   * Right-click a control at the control's OWN point, once the pointer can
   * reach it: the same scroll-then-verify contract `clickControl` has.
   *
   * Distinct from {@link PointerInput.rightClick}, which presses a rectangle
   * the caller measured and asks nothing about what is there. A rect measured
   * from a control inside a scrolling region is only the control's while the
   * region has not moved: measured on the Tokens panel, a chip eight groups
   * down reported `y = 1056` in a 720-tall viewport, the press landed outside
   * the window, and the menu that never opened was the first anyone heard of
   * it. Prefer this wherever a control is what is being right-clicked.
   */
  rightClickControl(
    element: ControlElement,
    options?: ControlActivationOptions,
  ): Promise<void>;
  movePointerTo(bounds: Rect, at?: RelativePoint): Promise<void>;
  beginHover(
    bounds: Rect,
    ...keys: [HeldKey, ...HeldKey[]]
  ): Promise<HeldPointerGesture>;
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
  beginDragBoundsBy(
    bounds: Rect,
    delta: Point,
    options?: GestureOptions,
  ): Promise<HeldPointerGesture>;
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

export interface HeldPointerGesture {
  release(): Promise<void>;
}

const ACTIVE_HELD_DRAGS = new WeakMap<
  object,
  Readonly<{ token: object; bounds: Rect }>
>();

/** Harness-only observation of the screen-space box covered by a held drag. */
export function getActiveHeldDragBounds(input: PointerInput): Rect | null {
  return ACTIVE_HELD_DRAGS.get(input)?.bounds ?? null;
}

export interface Input extends PointerInput {
  readonly keyboard: Keyboard;
  releaseAll(): Promise<void>;
}

type NamedExecutorFactory = (options: {
  readonly adapterKey: InputAdapterKey;
  readonly executeProgram: InputProgramExecutor;
  readonly binding?: InputBinding;
}) => InputProgramExecutor;

const NAMED_EXECUTOR_POLICIES = Object.freeze({
  'web-bidi': ({ executeProgram }) => executeProgram,
  'macos-native-pointer': ({ executeProgram }) => executeProgram,
  'macos-w3c': ({ executeProgram }) => executeProgram,
  'appium-touch':
    ({ adapterKey, binding }) =>
    async (program) => {
      if (binding === undefined) {
        throw new Error('appium-touch named input requires its input binding');
      }
      try {
        await performSinglePointerProgram(binding, program);
      } catch (error: unknown) {
        const capabilities = requiredCapabilities(program);
        if (capabilities.length !== 1 || capabilities[0] !== 'pointer') {
          throw new InputUnavailableError(adapterKey, program.id, error);
        }
        throw error;
      }
    },
} satisfies Record<InputAdapterKey, NamedExecutorFactory>);

function destinationPoint(bounds: Rect, destination: DragDestination) {
  const start = pointInBounds(bounds);
  if ('to' in destination) return pointInBounds(bounds, destination.to);
  return viewportPoint(
    Math.round(start.x + destination.by.x),
    Math.round(start.y + destination.by.y),
  );
}

export function createInput(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Input {
  const pointerAdapterKey = inputAdapterKey(
    target,
    automationProfile,
    'pointer',
  );
  const touchBinding =
    pointerAdapterKey === 'appium-touch'
      ? createTouchInputBinding(browser)
      : undefined;

  // Resolve every program independently: Mac2 transport selection depends on
  // the exact action shape (for example Shift+pointer versus Space+pointer),
  // not only on its required capability set. The transport factories are
  // stateless; native capability negotiation remains cached by the service.
  const executeProgram: InputProgramExecutor = async (program) => {
    let transport: ReturnType<typeof createInputProgramTransport>;
    try {
      transport = createInputProgramTransport(
        target,
        automationProfile,
        program,
        browser,
      );
    } catch (error: unknown) {
      throw new InputUnavailableError(pointerAdapterKey, program.id, error);
    }

    // Validate the route before touching the driver. Unsupported mixed-input
    // programs must keep failing without foregrounding or dispatching anything.
    transport.validate?.(program);

    const capabilities = requiredCapabilities(program);
    if (
      automationProfile.id === 'macos-mac2' &&
      (capabilities.includes('pointer') || capabilities.includes('scrollWheel'))
    ) {
      await browser.execute('macos: activateApp', {
        bundleId: NATIVE_E2E_PROFILE.identifier,
      });
    }

    await performInputProgram(transport, program);
  };

  const beginHeldProgram = async (
    program: InputProgram,
  ): Promise<HeldPointerGesture> => {
    try {
      // `held`: this program ends with a button or modifier still down, so
      // it would fail the complete-program rule.
      const transport = createInputProgramTransport(
        target,
        automationProfile,
        program,
        browser,
        { held: true },
      );
      // `beginInputProgram` performs only the synchronous support check here.
      // Return its promise without awaiting so driver perform/cleanup failures
      // retain their protocol identity instead of becoming "unavailable".
      return beginInputProgram(transport, program);
    } catch (error: unknown) {
      throw new InputUnavailableError(pointerAdapterKey, program.id, error);
    }
  };

  const executeNamed = NAMED_EXECUTOR_POLICIES[pointerAdapterKey]({
    adapterKey: pointerAdapterKey,
    executeProgram,
    ...(touchBinding === undefined ? {} : { binding: touchBinding }),
  });
  const controlActivation = createControlActivation(target, automationProfile, {
    driver: browser,
    executeProgram,
    ...(touchBinding === undefined ? {} : { touchBinding }),
  });

  const publicInput: Input = Object.freeze({
    keyboard: createKeyboard(executeProgram),
    async releaseAll(): Promise<void> {
      try {
        await releaseAllInputActions(automationProfile, browser);
      } finally {
        ACTIVE_HELD_DRAGS.delete(publicInput);
      }
    },
    async clickControl(
      element: ControlElement,
      options: ControlActivationOptions = {},
    ): Promise<void> {
      const activation = await controlActivation.prepare(element, options);
      await activation.activate();
    },
    async rightClickControl(
      element: ControlElement,
      options: ControlActivationOptions = {},
    ): Promise<void> {
      const activation = await controlActivation.prepare(element, {
        ...options,
        button: 'secondary',
      });
      await activation.activate();
    },
    async movePointerTo(
      bounds: Rect,
      at: RelativePoint = CENTER,
    ): Promise<void> {
      await executeNamed(movePointerGesture(pointInBounds(bounds, at)));
    },
    async beginHover(
      bounds: Rect,
      ...keys: [HeldKey, ...HeldKey[]]
    ): Promise<HeldPointerGesture> {
      return beginHeldProgram(beginHoverGesture(pointInBounds(bounds), keys));
    },
    async clickBounds(bounds: Rect, options: ClickOptions = {}): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await executeNamed(clickGesture(point, options));
    },
    async doubleClick(bounds: Rect, options: ClickOptions = {}): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await executeNamed(doubleClickGesture(point, options));
    },
    async rightClick(bounds: Rect, options: ClickOptions = {}): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await executeNamed(rightClickGesture(point, options));
    },
    async longPress(bounds: Rect, options: ClickOptions = {}): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await executeNamed(longPressGesture(point, options));
    },
    async dragBounds(options: BoundsDragOptions): Promise<void> {
      const start = pointInBounds(options.bounds, options.from);
      const end = pointInBounds(options.bounds, options.to);
      await executeNamed(dragGesture(start, end, options));
    },
    async dragBoundsBy(
      bounds: Rect,
      delta: Point,
      options: GestureOptions = {},
    ): Promise<void> {
      const start = pointInBounds(bounds);
      const sequence = dragByGesture(start, delta, options);
      await executeNamed(sequence);
    },
    async beginDragBoundsBy(
      bounds: Rect,
      delta: Point,
      options: GestureOptions = {},
    ): Promise<HeldPointerGesture> {
      const start = pointInBounds(bounds);
      const held = await beginHeldProgram(
        beginDragByGesture(start, delta, options),
      );
      const token = {};
      ACTIVE_HELD_DRAGS.set(publicInput, {
        token,
        bounds: {
          x: Math.min(start.x, start.x + delta.x),
          y: Math.min(start.y, start.y + delta.y),
          width: Math.abs(delta.x),
          height: Math.abs(delta.y),
        },
      });
      return Object.freeze({
        async release(): Promise<void> {
          try {
            await held.release();
          } finally {
            if (ACTIVE_HELD_DRAGS.get(publicInput)?.token === token) {
              ACTIVE_HELD_DRAGS.delete(publicInput);
            }
          }
        },
      });
    },
    async dragBoundsThrough(
      bounds: Rect,
      points: readonly RelativePoint[],
      options: GestureOptions = {},
    ): Promise<void> {
      const viewportPoints = points.map((point) =>
        pointInBounds(bounds, point),
      );
      await executeNamed(dragThroughGesture(viewportPoints, options));
    },
    async dragBoundsAndCancel(
      bounds: Rect,
      destination: DragDestination,
      options: GestureOptions = {},
    ): Promise<void> {
      const start = pointInBounds(bounds);
      const end = destinationPoint(bounds, destination);
      await executeNamed(dragAndCancelGesture(start, end, options));
    },
    async wheel(bounds: Rect, options: WheelOptions): Promise<void> {
      const point = pointInBounds(bounds, options.at);
      await executeNamed(wheelGesture(point, options));
    },
    async pinch(bounds: Rect, scale: number = 0.5): Promise<void> {
      if (!supportsCapability(target, 'multiTouch')) {
        throw new CapabilityUnavailableError('multiTouch', target.id);
      }
      const bindingKey = inputAdapterKey(
        target,
        automationProfile,
        'multiTouch',
      );
      const binding =
        bindingKey === pointerAdapterKey && touchBinding !== undefined
          ? touchBinding
          : bindingKey === 'appium-touch'
            ? createTouchInputBinding(browser)
            : undefined;
      const performPinch = binding?.pinch;
      if (performPinch === undefined) {
        throw new Error(
          `Input adapter ${JSON.stringify(bindingKey)} does not expose pinch`,
        );
      }
      if (!(scale > 0)) throw new Error('Pinch scale must be positive');
      const center = pointInBounds(bounds);
      await performPinchWithTrace(center, scale, () =>
        performPinch({ center, scale }),
      );
    },
    sequence(): InputComposer {
      return createInputComposer(executeProgram);
    },
  });
  return publicInput;
}
