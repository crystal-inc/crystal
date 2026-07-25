import {
  createInputProgram,
  requiredCapabilities as canonicalRequiredCapabilities,
  type InputAction as CanonicalInputAction,
  type InputProgram,
  type InputTick as CanonicalInputTick,
} from "./program.ts";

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
  readonly actions: readonly (
    | SequenceKeyDown
    | SequenceKeyUp
    | SequencePause
  )[];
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

export interface ViewportPoint {
  readonly coordinateSpace: "viewport";
  readonly x: number;
  readonly y: number;
}

export interface PhysicalKeyInputAction {
  readonly device: "key";
  readonly kind: "physicalKey";
  readonly type: "keyDown" | "keyUp";
  readonly key: string;
}

export interface TypedCharacterInputAction {
  readonly device: "key";
  readonly kind: "typedCharacter";
  readonly type: "keyDown" | "keyUp";
  readonly character: string;
}

export interface PointerMoveInputAction {
  readonly device: "pointer";
  readonly type: "pointerMove";
  readonly coordinateSpace: "viewport";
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
  readonly coordinateSpace: "viewport";
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly duration: number;
}

export interface PauseInputAction {
  readonly device: "pause";
  readonly type: "pause";
  readonly duration: number;
}

export type InputAction =
  | PhysicalKeyInputAction
  | TypedCharacterInputAction
  | PointerMoveInputAction
  | PointerButtonInputAction
  | WheelInputAction
  | PauseInputAction;

export interface InputTick {
  readonly actions: readonly InputAction[];
}

export function keyDown(key: string): PhysicalKeyInputAction {
  return { device: "key", kind: "physicalKey", type: "keyDown", key };
}

export function keyUp(key: string): PhysicalKeyInputAction {
  return { device: "key", kind: "physicalKey", type: "keyUp", key };
}

export function typedCharacterDown(
  character: string,
): TypedCharacterInputAction {
  return {
    device: "key",
    kind: "typedCharacter",
    type: "keyDown",
    character,
  };
}

export function typedCharacterUp(character: string): TypedCharacterInputAction {
  return {
    device: "key",
    kind: "typedCharacter",
    type: "keyUp",
    character,
  };
}

export function viewportPoint(x: number, y: number): ViewportPoint {
  return Object.freeze({ coordinateSpace: "viewport", x, y });
}

export function pointerMove(
  point: ViewportPoint,
  duration = 0,
): PointerMoveInputAction {
  return {
    device: "pointer",
    type: "pointerMove",
    coordinateSpace: point.coordinateSpace,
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
  point: ViewportPoint,
  deltaX: number,
  deltaY: number,
  duration = 0,
): WheelInputAction {
  return {
    device: "wheel",
    type: "scroll",
    coordinateSpace: point.coordinateSpace,
    x: point.x,
    y: point.y,
    deltaX,
    deltaY,
    duration,
  };
}

export function pause(duration: number): PauseInputAction {
  return { device: "pause", type: "pause", duration };
}

export function tick(...actions: readonly InputAction[]): InputTick {
  return { actions };
}

const NAMED_KEYS: Readonly<Record<NamedKey, string>> = Object.freeze({
  Alt: "\uE00A",
  Control: "\uE009",
  Meta: "\uE03D",
  Shift: "\uE008",
  Space: "\uE00D",
  Enter: "\uE007",
  Tab: "\uE004",
  Escape: "\uE00C",
  Backspace: "\uE003",
  Delete: "\uE017",
  ArrowLeft: "\uE012",
  ArrowRight: "\uE014",
  ArrowUp: "\uE013",
  ArrowDown: "\uE015",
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
    coordinateSpace: unknown;
    x: number;
    y: number;
    duration: number;
  }>,
): void {
  if (action.coordinateSpace !== "viewport") {
    throw new Error("Input action requires viewport coordinate space");
  }
  if (
    !Number.isSafeInteger(action.x) ||
    !Number.isSafeInteger(action.y) ||
    action.x < 0 ||
    action.y < 0
  ) {
    throw new Error("Viewport coordinates must be non-negative safe integers");
  }
  if (!Number.isSafeInteger(action.duration) || action.duration < 0) {
    throw new Error(
      "Input action duration must be a non-negative safe integer",
    );
  }
}

type KeyInputAction = PhysicalKeyInputAction | TypedCharacterInputAction;

function keyActionValue(action: KeyInputAction): string {
  if (action.kind === "physicalKey") return encodeKey(action.key);

  const codePoints = [...action.character];
  const codePoint = action.character.codePointAt(0);
  if (
    codePoints.length !== 1 ||
    codePoint === undefined ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    throw new Error(
      "Typed character must contain exactly one Unicode code point",
    );
  }
  // U+E000..U+E05D is the WebDriver protocol's reserved private-use range
  // for non-text keys. Accepting one here would let a typed-character action
  // masquerade as a physical special key at the transport boundary.
  if (codePoint >= 0xe000 && codePoint <= 0xe05d) {
    throw new Error(
      "Reserved WebDriver private-use key cannot be a typed character",
    );
  }
  return action.character;
}

function keyActionLabel(action: KeyInputAction): string {
  return action.kind === "physicalKey" ? action.key : action.character;
}

function validateInputSequence(id: string, ticks: readonly InputTick[]): void {
  if (typeof id !== "string" || id.trim().length === 0) {
    throw new Error("Input sequence id must be non-empty");
  }
  if (ticks.length === 0) {
    throw new Error("Empty sequence: it must contain an action");
  }

  const pressedKeys = new Map<
    string,
    Readonly<{ kind: KeyInputAction["kind"]; label: string }>
  >();
  const pressedButtons = new Set<PointerButton>();
  let actionCount = 0;

  for (const [tickIndex, inputTick] of ticks.entries()) {
    const pauseAction = inputTick.actions.find(
      (action) => action.device === "pause",
    );
    if (pauseAction !== undefined && inputTick.actions.length !== 1) {
      throw new Error(`Tick ${tickIndex} pause must be its only action`);
    }
    const devices = new Set<InputAction["device"]>();
    for (const action of inputTick.actions) {
      actionCount += 1;
      if (devices.has(action.device)) {
        throw new Error(
          `Tick ${tickIndex} contains two actions for the ${action.device} device`,
        );
      }
      devices.add(action.device);

      if (action.device === "pause") {
        if (!Number.isSafeInteger(action.duration) || action.duration < 0) {
          throw new Error(
            "Input pause duration must be a non-negative safe integer",
          );
        }
        continue;
      }

      if (action.device === "key") {
        const value = keyActionValue(action);
        const label = keyActionLabel(action);
        if (action.type === "keyDown") {
          if (pressedKeys.has(value)) {
            throw new Error(`Key already down: ${label}`);
          }
          pressedKeys.set(value, { kind: action.kind, label });
        } else {
          const pressedKey = pressedKeys.get(value);
          if (pressedKey === undefined) {
            throw new Error(`Key is not down: ${label}`);
          }
          if (pressedKey.kind !== action.kind) {
            throw new Error(
              `Cannot release ${JSON.stringify(label)} with a different key kind`,
            );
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
      if (
        !Number.isSafeInteger(action.deltaX) ||
        !Number.isSafeInteger(action.deltaY)
      ) {
        throw new Error("Wheel deltas must be signed safe integers");
      }
      if (action.deltaX === 0 && action.deltaY === 0) {
        throw new Error("Wheel deltas cannot both be zero");
      }
    }
  }

  if (actionCount === 0) {
    throw new Error("Empty sequence: it must contain an action");
  }
  if (
    !ticks.some((inputTick) =>
      inputTick.actions.some((action) => action.device !== "pause"),
    )
  ) {
    throw new Error("Input sequence requires at least one input source");
  }
  const heldKey = pressedKeys.values().next().value?.label;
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
  const pointerSourceActions: PointerSequenceInputSource["actions"][number][] =
    [];
  const wheelActions: WheelSequenceInputSource["actions"][number][] = [];
  let hasKey = false;
  let hasPointer = false;
  let hasWheel = false;

  for (const inputTick of ticks) {
    const exactPause = inputTick.actions.find(
      (action): action is PauseInputAction => action.device === "pause",
    );
    const tickPause: SequencePause =
      exactPause === undefined
        ? PAUSE
        : { type: "pause", duration: exactPause.duration };
    const keyAction = inputTick.actions.find(
      (action) => action.device === "key",
    );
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
      keyActions.push({
        type: keyAction.type,
        value: keyActionValue(keyAction),
      });
    } else {
      keyActions.push(tickPause);
    }

    if (pointerAction?.type === "pointerMove") {
      pointerSourceActions.push({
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
      pointerSourceActions.push({
        type: pointerAction.type,
        button: pointerButton(pointerAction.button),
      });
    } else {
      pointerSourceActions.push(tickPause);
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
      wheelActions.push(tickPause);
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
      actions: pointerSourceActions,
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

function compatibilityAction(
  action: CanonicalInputAction,
  duration: number,
): InputAction {
  if (action.device === "pointer" && action.type === "pointerMove") {
    return { ...action, duration };
  }
  if (action.device === "wheel") {
    return { ...action, duration };
  }
  return action;
}

function compatibilityTicks(
  inputTick: CanonicalInputTick,
): readonly InputTick[] {
  if (inputTick.actions.length === 0) {
    return [{ actions: [pause(inputTick.durationMs)] }];
  }

  const actionTick: InputTick = {
    actions: inputTick.actions.map((action) =>
      compatibilityAction(action, inputTick.durationMs),
    ),
  };
  const carriesDuration = inputTick.actions.some(
    (action) =>
      action.device === "wheel" ||
      (action.device === "pointer" && action.type === "pointerMove"),
  );
  if (inputTick.durationMs === 0 || carriesDuration) return [actionTick];

  return [actionTick, { actions: [pause(inputTick.durationMs)] }];
}

/**
 * Temporary Task 2 bridge. Canonical producers build an InputProgram; current
 * transports still consume the synchronized W3C sequence snapshot.
 */
export function compileInputProgram(program: InputProgram): InputSequence {
  const validated = createInputProgram(program.id, program.ticks);
  const sequence = compileInputSequence(
    validated.id,
    validated.ticks.flatMap(compatibilityTicks),
  );
  const requiredCapabilities: SequenceCapability[] = [
    ...canonicalRequiredCapabilities(validated),
  ];
  return deepFreeze({ ...sequence, requiredCapabilities });
}
