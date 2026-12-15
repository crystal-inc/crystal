import {
  createHeldInputProgramPrefix,
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  pointerDown,
  pointerMove,
  pointerUp,
  viewportPoint,
  waitTick,
  wheelScroll,
  type HeldKey,
  type InputProgram,
  type InputTick,
  type PointerButton,
  type ViewportPoint,
} from './program.ts';
import {
  APPROACH_DURATION_MS,
  DOUBLE_CLICK_PAUSE_MS,
  LONG_PRESS_HOLD_MS,
  WHEEL_SCROLL_DURATION_MS,
  dragDuration,
  dragThroughDurations,
} from './motionProfile.ts';
import {
  assertViewportPoint,
  type Point,
  type Rect,
  type RelativePoint,
} from './geometry.ts';

export interface ModifierOptions {
  readonly whileHolding?: readonly HeldKey[];
}

export interface GestureOptions extends ModifierOptions {
  readonly button?: PointerButton;
}

export interface ClickOptions extends ModifierOptions {
  readonly at?: RelativePoint;
}

export interface BoundsDragOptions extends GestureOptions {
  readonly bounds: Rect;
  readonly from: RelativePoint;
  readonly to: RelativePoint;
}

export interface WheelOptions extends ModifierOptions {
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly at?: RelativePoint;
  /**
   * How long this one wheel event occupies, in ms. Defaults to a deliberate
   * 100 ms step; a trackpad stream is 8 (120 Hz) or 16 (60 Hz).
   */
  readonly durationMs?: number;
}

const HELD_KEYS: ReadonlySet<string> = new Set<HeldKey>([
  'Shift',
  'Alt',
  'Meta',
  'Control',
  'Space',
]);

export function normalizeHeldKeys(
  options: ModifierOptions,
): readonly HeldKey[] {
  const result: HeldKey[] = [];
  const seen = new Set<HeldKey>();
  for (const key of options.whileHolding ?? []) {
    if (!HELD_KEYS.has(key)) {
      throw new Error(`Unsupported held key ${JSON.stringify(key)}`);
    }
    if (!seen.has(key)) {
      seen.add(key);
      result.push(key);
    }
  }
  return result;
}

function compileGesture(
  id: string,
  body: readonly InputTick[],
  options: ModifierOptions,
): InputProgram {
  const modifiers = normalizeHeldKeys(options);
  if (body.length === 0) throw new Error('Gesture requires an input action');
  const ticks: InputTick[] = modifiers.map((modifier) =>
    inputTick([keyDown(modifier)]),
  );
  ticks.push(...body);
  for (const modifier of modifiers.toReversed())
    ticks.push(inputTick([keyUp(modifier)]));
  return createInputProgram(id, ticks);
}

function compileHeldGesture(
  id: string,
  body: readonly InputTick[],
  release: readonly InputTick[],
  options: ModifierOptions,
): InputProgram {
  const modifiers = normalizeHeldKeys(options);
  if (body.length === 0) throw new Error('Gesture requires an input action');
  const complete = compileGesture(id, [...body, ...release], options);

  // Validate the held prefix as part of a complete canonical gesture, then
  // deliberately retain its depressed pointer/key state for the transport-
  // owned release. Ordinary input programs remain complete-by-contract.
  return createHeldInputProgramPrefix(
    id,
    complete.ticks.slice(0, modifiers.length + body.length),
  );
}

function approach(point: ViewportPoint): InputTick {
  return inputTick([pointerMove(point)], APPROACH_DURATION_MS);
}

export function movePointerGesture(
  point: ViewportPoint,
  options: ModifierOptions = {},
): InputProgram {
  return compileGesture('move-pointer', [approach(point)], options);
}

export function beginHoverGesture(
  point: ViewportPoint,
  keys: readonly [HeldKey, ...HeldKey[]],
): InputProgram {
  return compileHeldGesture('held-hover', [approach(point)], [], {
    whileHolding: keys,
  });
}

export function clickGesture(
  point: ViewportPoint,
  options: ClickOptions = {},
): InputProgram {
  return compileGesture(
    'click',
    [
      approach(point),
      inputTick([pointerDown('left')]),
      inputTick([pointerUp('left')]),
    ],
    options,
  );
}

export function doubleClickGesture(
  point: ViewportPoint,
  options: ClickOptions = {},
): InputProgram {
  return compileGesture(
    'double-click',
    [
      approach(point),
      inputTick([pointerDown('left')]),
      inputTick([pointerUp('left')]),
      waitTick(DOUBLE_CLICK_PAUSE_MS),
      inputTick([pointerDown('left')]),
      inputTick([pointerUp('left')]),
    ],
    options,
  );
}

export function rightClickGesture(
  point: ViewportPoint,
  options: ClickOptions = {},
): InputProgram {
  return compileGesture(
    'right-click',
    [
      approach(point),
      inputTick([pointerDown('right')]),
      inputTick([pointerUp('right')]),
    ],
    options,
  );
}

export function longPressGesture(
  point: ViewportPoint,
  options: ClickOptions = {},
): InputProgram {
  return compileGesture(
    'long-press',
    [
      approach(point),
      inputTick([pointerDown('left')]),
      waitTick(LONG_PRESS_HOLD_MS),
      inputTick([pointerUp('left')]),
    ],
    options,
  );
}

export function dragGesture(
  start: ViewportPoint,
  end: ViewportPoint,
  options: GestureOptions = {},
): InputProgram {
  const button = options.button ?? 'left';
  return compileGesture(
    'drag',
    [
      approach(start),
      inputTick([pointerDown(button)]),
      inputTick([pointerMove(end)], dragDuration(start, end)),
      inputTick([pointerUp(button)]),
    ],
    options,
  );
}

/**
 * Approach, press, and move without releasing the pointer or held modifiers.
 * The web BiDi transport owns the eventual all-sources release.
 */
export function beginDragGesture(
  start: ViewportPoint,
  end: ViewportPoint,
  options: GestureOptions = {},
): InputProgram {
  const button = options.button ?? 'left';
  return compileHeldGesture(
    'held-drag',
    [
      approach(start),
      inputTick([pointerDown(button)]),
      inputTick([pointerMove(end)], dragDuration(start, end)),
    ],
    [inputTick([pointerUp(button)])],
    options,
  );
}

export function beginDragByGesture(
  start: ViewportPoint,
  delta: Point,
  options: GestureOptions = {},
): InputProgram {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) {
    throw new Error('Pointer drag requires a finite delta');
  }
  const end = viewportPoint(
    Math.round(start.x + delta.x),
    Math.round(start.y + delta.y),
  );
  assertViewportPoint(end);
  return beginDragGesture(start, end, options);
}

export function dragByGesture(
  start: ViewportPoint,
  delta: Point,
  options: GestureOptions = {},
): InputProgram {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) {
    throw new Error('Pointer drag requires a finite delta');
  }
  const end = viewportPoint(
    Math.round(start.x + delta.x),
    Math.round(start.y + delta.y),
  );
  assertViewportPoint(end);
  return dragGesture(start, end, options);
}

export function dragThroughGesture(
  points: readonly ViewportPoint[],
  options: GestureOptions = {},
): InputProgram {
  if (points.length < 2) {
    throw new Error('Drag through requires at least two points');
  }
  const [start, ...destinations] = points;
  const durations = dragThroughDurations(points);
  const button = options.button ?? 'left';
  const moves = destinations.map((point, index) =>
    inputTick([pointerMove(point)], durations[index] as number),
  );
  return compileGesture(
    'drag-through',
    [
      approach(start as ViewportPoint),
      inputTick([pointerDown(button)]),
      ...moves,
      inputTick([pointerUp(button)]),
    ],
    options,
  );
}

export function dragAndCancelGesture(
  start: ViewportPoint,
  end: ViewportPoint,
  options: GestureOptions = {},
): InputProgram {
  const button = options.button ?? 'left';
  return compileGesture(
    'drag-and-cancel',
    [
      approach(start),
      inputTick([pointerDown(button)]),
      inputTick([pointerMove(end)], dragDuration(start, end)),
      inputTick([keyDown('Escape')]),
      inputTick([keyUp('Escape')]),
      inputTick([pointerUp(button)]),
    ],
    options,
  );
}

export function wheelGesture(
  point: ViewportPoint,
  options: WheelOptions,
): InputProgram {
  return compileGesture(
    'wheel',
    [
      inputTick(
        [wheelScroll(point, options.deltaX ?? 0, options.deltaY ?? 0)],
        WHEEL_SCROLL_DURATION_MS,
      ),
    ],
    options,
  );
}
