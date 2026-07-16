import type { Point } from "./actionTrace.js";
import type {
  PointerButton,
  PointerInputSource,
  PointerStep,
} from "./inputBinding.js";

/** Gap between the two clicks of a double-click (a W3C `pause`, not a sleep). */
export const DOUBLE_CLICK_PAUSE_MS = 50;
/** Hold duration that turns a press into a long-press. */
export const LONG_PRESS_HOLD_MS = 600;
/** Duration of a drag's travel move; also its native `pause`-free equivalent. */
export const DRAG_MOVE_DURATION_MS = 300;

const MOUSE_ID = "glaze-mouse";
const LEFT: PointerButton = 0;
const RIGHT: PointerButton = 2;

function moveStep(point: Point, duration: number): PointerStep {
  return {
    type: "pointerMove",
    origin: "viewport",
    x: point.x,
    y: point.y,
    duration,
  };
}

function downStep(button: PointerButton): PointerStep {
  return { type: "pointerDown", button };
}

function upStep(button: PointerButton): PointerStep {
  return { type: "pointerUp", button };
}

function pauseStep(duration: number): PointerStep {
  return { type: "pause", duration };
}

function pointerSource(steps: readonly PointerStep[]): PointerInputSource {
  return Object.freeze({
    type: "pointer",
    id: MOUSE_ID,
    parameters: Object.freeze({ pointerType: "mouse" as const }),
    actions: Object.freeze([...steps]),
  });
}

export function clickGesture(point: Point): PointerInputSource {
  return pointerSource([moveStep(point, 0), downStep(LEFT), upStep(LEFT)]);
}

export function doubleClickGesture(point: Point): PointerInputSource {
  return pointerSource([
    moveStep(point, 0),
    downStep(LEFT),
    upStep(LEFT),
    pauseStep(DOUBLE_CLICK_PAUSE_MS),
    downStep(LEFT),
    upStep(LEFT),
  ]);
}

export function rightClickGesture(point: Point): PointerInputSource {
  return pointerSource([moveStep(point, 0), downStep(RIGHT), upStep(RIGHT)]);
}

export function dragGesture(
  start: Point,
  end: Point,
  moveDuration: number = DRAG_MOVE_DURATION_MS,
): PointerInputSource {
  return pointerSource([
    moveStep(start, 0),
    downStep(LEFT),
    moveStep(end, moveDuration),
    upStep(LEFT),
  ]);
}

export function longPressGesture(
  point: Point,
  holdMs: number = LONG_PRESS_HOLD_MS,
): PointerInputSource {
  return pointerSource([
    moveStep(point, 0),
    downStep(LEFT),
    pauseStep(holdMs),
    upStep(LEFT),
  ]);
}
