import { compileInputProgram, type InputSequence } from "./sequence.ts";
import {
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
  type InputTick,
  type PointerButton,
  type ViewportPoint,
} from "./program.ts";
import {
  APPROACH_DURATION_MS,
  DOUBLE_CLICK_PAUSE_MS,
  LONG_PRESS_HOLD_MS,
  WHEEL_SCROLL_DURATION_MS,
  dragDuration,
  dragThroughDurations,
} from "./motionProfile.ts";
import {
  assertViewportPoint,
  type Point,
  type Rect,
  type RelativePoint,
} from "./geometry.ts";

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
}

const HELD_KEYS: ReadonlySet<string> = new Set<HeldKey>([
  "Shift",
  "Alt",
  "Meta",
  "Control",
  "Space",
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
): InputSequence {
  const modifiers = normalizeHeldKeys(options);
  if (body.length === 0) throw new Error("Gesture requires an input action");
  const ticks: InputTick[] = modifiers.map((modifier) =>
    inputTick([keyDown(modifier)]),
  );
  ticks.push(...body);
  for (const modifier of modifiers.toReversed())
    ticks.push(inputTick([keyUp(modifier)]));
  return compileInputProgram(createInputProgram(id, ticks));
}

function approach(point: ViewportPoint): InputTick {
  return inputTick([pointerMove(point)], APPROACH_DURATION_MS);
}

export function movePointerGesture(
  point: ViewportPoint,
  options: ModifierOptions = {},
): InputSequence {
  return compileGesture("move-pointer", [approach(point)], options);
}

export function clickGesture(
  point: ViewportPoint,
  options: ClickOptions = {},
): InputSequence {
  return compileGesture(
    "click",
    [
      approach(point),
      inputTick([pointerDown("left")]),
      inputTick([pointerUp("left")]),
    ],
    options,
  );
}

export function doubleClickGesture(
  point: ViewportPoint,
  options: ClickOptions = {},
): InputSequence {
  return compileGesture(
    "double-click",
    [
      approach(point),
      inputTick([pointerDown("left")]),
      inputTick([pointerUp("left")]),
      waitTick(DOUBLE_CLICK_PAUSE_MS),
      inputTick([pointerDown("left")]),
      inputTick([pointerUp("left")]),
    ],
    options,
  );
}

export function rightClickGesture(
  point: ViewportPoint,
  options: ClickOptions = {},
): InputSequence {
  return compileGesture(
    "right-click",
    [
      approach(point),
      inputTick([pointerDown("right")]),
      inputTick([pointerUp("right")]),
    ],
    options,
  );
}

export function longPressGesture(
  point: ViewportPoint,
  options: ClickOptions = {},
): InputSequence {
  return compileGesture(
    "long-press",
    [
      approach(point),
      inputTick([pointerDown("left")]),
      waitTick(LONG_PRESS_HOLD_MS),
      inputTick([pointerUp("left")]),
    ],
    options,
  );
}

export function dragGesture(
  start: ViewportPoint,
  end: ViewportPoint,
  options: GestureOptions = {},
): InputSequence {
  const button = options.button ?? "left";
  return compileGesture(
    "drag",
    [
      approach(start),
      inputTick([pointerDown(button)]),
      inputTick([pointerMove(end)], dragDuration(start, end)),
      inputTick([pointerUp(button)]),
    ],
    options,
  );
}

export function dragByGesture(
  start: ViewportPoint,
  delta: Point,
  options: GestureOptions = {},
): InputSequence {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) {
    throw new Error("Pointer drag requires a finite delta");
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
): InputSequence {
  if (points.length < 2) {
    throw new Error("Drag through requires at least two points");
  }
  const [start, ...destinations] = points;
  const durations = dragThroughDurations(points);
  const button = options.button ?? "left";
  const moves = destinations.map((point, index) =>
    inputTick([pointerMove(point)], durations[index] as number),
  );
  return compileGesture(
    "drag-through",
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
): InputSequence {
  const button = options.button ?? "left";
  return compileGesture(
    "drag-and-cancel",
    [
      approach(start),
      inputTick([pointerDown(button)]),
      inputTick([pointerMove(end)], dragDuration(start, end)),
      inputTick([keyDown("Escape")]),
      inputTick([keyUp("Escape")]),
      inputTick([pointerUp(button)]),
    ],
    options,
  );
}

export function wheelGesture(
  point: ViewportPoint,
  options: WheelOptions,
): InputSequence {
  return compileGesture(
    "wheel",
    [
      inputTick(
        [wheelScroll(point, options.deltaX ?? 0, options.deltaY ?? 0)],
        WHEEL_SCROLL_DURATION_MS,
      ),
    ],
    options,
  );
}
