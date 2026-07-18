import { Key } from "webdriverio";

export type PointerButton = "left" | "middle" | "right";
export type HeldKey = "Shift" | "Alt" | "Meta" | "Control" | "Space";
export type NamedKey =
  | HeldKey
  | "Enter"
  | "Tab"
  | "Escape"
  | "Backspace"
  | "Delete"
  | "ArrowLeft"
  | "ArrowRight"
  | "ArrowUp"
  | "ArrowDown";
export type SequenceCapability = "pointer" | "keyboard" | "scrollWheel";

export interface SequencePause {
  readonly type: "pause";
  readonly duration: number;
}

export interface SequencePointerMove {
  readonly type: "pointerMove";
  readonly origin: "viewport";
  readonly x: number;
  readonly y: number;
  readonly duration: number;
}

export interface SequencePointerDown {
  readonly type: "pointerDown";
  readonly button: 0 | 1 | 2;
}

export interface SequencePointerUp {
  readonly type: "pointerUp";
  readonly button: 0 | 1 | 2;
}

export interface SequenceKeyDown {
  readonly type: "keyDown";
  readonly value: string;
}

export interface SequenceKeyUp {
  readonly type: "keyUp";
  readonly value: string;
}

export interface SequenceWheelScroll {
  readonly type: "scroll";
  readonly origin: "viewport";
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly duration: number;
}

export interface PointerSequenceInputSource {
  readonly type: "pointer";
  readonly id: string;
  readonly parameters: Readonly<{ pointerType: "mouse" }>;
  readonly actions: readonly (
    | SequencePointerMove
    | SequencePointerDown
    | SequencePointerUp
    | SequencePause
  )[];
}

export interface KeySequenceInputSource {
  readonly type: "key";
  readonly id: string;
  readonly actions: readonly (SequenceKeyDown | SequenceKeyUp | SequencePause)[];
}

export interface WheelSequenceInputSource {
  readonly type: "wheel";
  readonly id: string;
  readonly actions: readonly (SequenceWheelScroll | SequencePause)[];
}

export type SequenceInputSource =
  | PointerSequenceInputSource
  | KeySequenceInputSource
  | WheelSequenceInputSource;

export interface InputSequence {
  readonly id: string;
  readonly requiredCapabilities: readonly SequenceCapability[];
  readonly sources: readonly SequenceInputSource[];
}

export interface KeyInputAction {
  readonly device: "key";
  readonly type: "keyDown" | "keyUp";
  readonly key: string;
}

export interface PointerMoveInputAction {
  readonly device: "pointer";
  readonly type: "pointerMove";
  readonly origin: unknown;
  readonly x: number;
  readonly y: number;
  readonly duration: number;
}

export interface PointerButtonInputAction {
  readonly device: "pointer";
  readonly type: "pointerDown" | "pointerUp";
  readonly button: PointerButton;
}

export interface WheelInputAction {
  readonly device: "wheel";
  readonly type: "scroll";
  readonly origin: unknown;
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly duration: number;
}

export type InputAction =
  | KeyInputAction
  | PointerMoveInputAction
  | PointerButtonInputAction
  | WheelInputAction;

export interface InputTick {
  readonly actions: readonly InputAction[];
}

export function keyDown(key: string): KeyInputAction {
  return { device: "key", type: "keyDown", key };
}

export function keyUp(key: string): KeyInputAction {
  return { device: "key", type: "keyUp", key };
}

export function pointerMove(
  point: Readonly<{ x: number; y: number }>,
  duration = 0,
): PointerMoveInputAction {
  return {
    device: "pointer",
    type: "pointerMove",
    origin: coordinateOrigin(point),
    x: point.x,
    y: point.y,
    duration,
  };
}

export function pointerDown(button: PointerButton): PointerButtonInputAction {
  return { device: "pointer", type: "pointerDown", button };
}

export function pointerUp(button: PointerButton): PointerButtonInputAction {
  return { device: "pointer", type: "pointerUp", button };
}

export function wheelScroll(
  point: Readonly<{ x: number; y: number }>,
  deltaX: number,
  deltaY: number,
  duration = 0,
): WheelInputAction {
  return {
    device: "wheel",
    type: "scroll",
    origin: coordinateOrigin(point),
    x: point.x,
    y: point.y,
    deltaX,
    deltaY,
    duration,
  };
}

export function tick(...actions: readonly InputAction[]): InputTick {
  return { actions };
}

function coordinateOrigin(point: Readonly<{ x: number; y: number }>): unknown {
  const coordinate = point as Readonly<{
    origin?: unknown;
    relative?: unknown;
  }>;
  if (coordinate.origin !== undefined) return coordinate.origin;
  return "relative" in coordinate ? "relative" : "viewport";
}

const NAMED_KEYS: Readonly<Record<NamedKey, string>> = Object.freeze({
  Alt: Key.Alt,
  Control: Key.Control,
  Meta: Key.Command,
  Shift: Key.Shift,
  Space: Key.Space,
  Enter: Key.Enter,
  Tab: Key.Tab,
  Escape: Key.Escape,
  Backspace: Key.Backspace,
  Delete: Key.Delete,
  ArrowLeft: Key.ArrowLeft,
  ArrowRight: Key.ArrowRight,
  ArrowUp: Key.ArrowUp,
  ArrowDown: Key.ArrowDown,
});

export function encodeKey(key: string): string {
  if (Object.hasOwn(NAMED_KEYS, key)) return NAMED_KEYS[key as NamedKey];
  if (/^[A-Za-z0-9]$/.test(key)) return key.toLowerCase();
  throw new Error(`Unsupported key ${JSON.stringify(key)}`);
}

function pointerButton(button: PointerButton): 0 | 1 | 2 {
  if (button === "left") return 0;
  if (button === "middle") return 1;
  if (button === "right") return 2;
  throw new Error(`Unsupported pointer button ${JSON.stringify(button)}`);
}

const PAUSE: SequencePause = { type: "pause", duration: 0 };

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function validateViewportAction(
  action: Readonly<{
    origin: unknown;
    x: number;
    y: number;
    duration: number;
  }>,
): void {
  if (action.origin !== "viewport") {
    if (action.origin === "relative") {
      throw new Error("Relative coordinates cannot enter the protocol compiler");
    }
    throw new Error(
      `Unsupported coordinate origin ${JSON.stringify(action.origin)}`,
    );
  }
  if (
    !Number.isFinite(action.x) ||
    !Number.isFinite(action.y) ||
    action.x < 0 ||
    action.y < 0
  ) {
    throw new Error("Viewport coordinates must be finite and non-negative");
  }
  if (!Number.isFinite(action.duration) || action.duration < 0) {
    throw new Error("Input action duration must be finite and non-negative");
  }
}

function validateInputSequence(id: string, ticks: readonly InputTick[]): void {
  if (typeof id !== "string" || id.trim().length === 0) {
    throw new Error("Input sequence id must be non-empty");
  }
  if (ticks.length === 0) {
    throw new Error("Empty sequence: it must contain an action");
  }

  const pressedKeys = new Map<string, string>();
  const pressedButtons = new Set<PointerButton>();
  let actionCount = 0;

  for (const [tickIndex, inputTick] of ticks.entries()) {
    const devices = new Set<InputAction["device"]>();
    for (const action of inputTick.actions) {
      actionCount += 1;
      if (devices.has(action.device)) {
        throw new Error(
          `Tick ${tickIndex} contains two actions for the ${action.device} device`,
        );
      }
      devices.add(action.device);

      if (action.device === "key") {
        const value = encodeKey(action.key);
        if (action.type === "keyDown") {
          if (pressedKeys.has(value)) {
            throw new Error(`Key already down: ${action.key}`);
          }
          pressedKeys.set(value, action.key);
        } else {
          if (!pressedKeys.has(value)) {
            throw new Error(`Key is not down: ${action.key}`);
          }
          pressedKeys.delete(value);
        }
        continue;
      }

      if (action.device === "pointer") {
        if (action.type === "pointerMove") {
          validateViewportAction(action);
          continue;
        }

        pointerButton(action.button);
        if (action.type === "pointerDown") {
          if (pressedButtons.has(action.button)) {
            throw new Error(`Pointer button already down: ${action.button}`);
          }
          pressedButtons.add(action.button);
        } else {
          if (!pressedButtons.has(action.button)) {
            throw new Error(`Pointer button is not down: ${action.button}`);
          }
          pressedButtons.delete(action.button);
        }
        continue;
      }

      validateViewportAction(action);
      if (!Number.isFinite(action.deltaX) || !Number.isFinite(action.deltaY)) {
        throw new Error("Wheel deltas must be finite");
      }
      if (action.deltaX === 0 && action.deltaY === 0) {
        throw new Error("Wheel deltas cannot both be zero");
      }
    }
  }

  if (actionCount === 0) {
    throw new Error("Empty sequence: it must contain an action");
  }
  const heldKey = pressedKeys.values().next().value;
  if (heldKey !== undefined) {
    throw new Error(`Key still down at sequence end: ${heldKey}`);
  }
  const heldButton = pressedButtons.values().next().value;
  if (heldButton !== undefined) {
    throw new Error(`Pointer button still down at sequence end: ${heldButton}`);
  }
}

export function compileInputSequence(
  id: string,
  ticks: readonly InputTick[],
): InputSequence {
  validateInputSequence(id, ticks);
  const keyActions: KeySequenceInputSource["actions"][number][] = [];
  const pointerActions: PointerSequenceInputSource["actions"][number][] = [];
  const wheelActions: WheelSequenceInputSource["actions"][number][] = [];
  let hasKey = false;
  let hasPointer = false;
  let hasWheel = false;

  for (const inputTick of ticks) {
    const keyAction = inputTick.actions.find((action) => action.device === "key");
    const pointerAction = inputTick.actions.find(
      (action) => action.device === "pointer",
    );
    const wheelAction = inputTick.actions.find(
      (action) => action.device === "wheel",
    );
    hasKey ||= keyAction !== undefined;
    hasPointer ||= pointerAction !== undefined;
    hasWheel ||= wheelAction !== undefined;

    if (keyAction?.type === "keyDown" || keyAction?.type === "keyUp") {
      keyActions.push({ type: keyAction.type, value: encodeKey(keyAction.key) });
    } else {
      keyActions.push(PAUSE);
    }

    if (pointerAction?.type === "pointerMove") {
      pointerActions.push({
        type: "pointerMove",
        origin: "viewport",
        x: pointerAction.x,
        y: pointerAction.y,
        duration: pointerAction.duration,
      });
    } else if (
      pointerAction?.type === "pointerDown" ||
      pointerAction?.type === "pointerUp"
    ) {
      pointerActions.push({
        type: pointerAction.type,
        button: pointerButton(pointerAction.button),
      });
    } else {
      pointerActions.push(PAUSE);
    }

    if (wheelAction?.type === "scroll") {
      wheelActions.push({
        type: "scroll",
        origin: "viewport",
        x: wheelAction.x,
        y: wheelAction.y,
        deltaX: wheelAction.deltaX,
        deltaY: wheelAction.deltaY,
        duration: wheelAction.duration,
      });
    } else {
      wheelActions.push(PAUSE);
    }
  }

  const sources: SequenceInputSource[] = [];
  if (hasKey) {
    sources.push({ type: "key", id: "glaze-keyboard", actions: keyActions });
  }
  if (hasPointer) {
    sources.push({
      type: "pointer",
      id: "glaze-mouse",
      parameters: { pointerType: "mouse" },
      actions: pointerActions,
    });
  }
  if (hasWheel) {
    sources.push({ type: "wheel", id: "glaze-wheel", actions: wheelActions });
  }

  const requiredCapabilities: SequenceCapability[] = [];
  if (hasPointer) requiredCapabilities.push("pointer");
  if (hasKey) requiredCapabilities.push("keyboard");
  if (hasWheel) requiredCapabilities.push("scrollWheel");

  return deepFreeze({ id, requiredCapabilities, sources });
}
