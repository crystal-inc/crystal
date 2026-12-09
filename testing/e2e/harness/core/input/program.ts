export type PointerButton = 'left' | 'middle' | 'right';
export type HeldKey = 'Shift' | 'Alt' | 'Meta' | 'Control' | 'Space';
export type InputCapability = 'pointer' | 'keyboard' | 'scrollWheel';

export interface ViewportPoint {
  readonly coordinateSpace: 'viewport';
  readonly x: number;
  readonly y: number;
}

export interface PhysicalKeyInputAction {
  readonly device: 'key';
  readonly kind: 'physicalKey';
  readonly type: 'keyDown' | 'keyUp';
  readonly key: string;
}

export interface TypedCharacterInputAction {
  readonly device: 'key';
  readonly kind: 'typedCharacter';
  readonly type: 'keyDown' | 'keyUp';
  readonly character: string;
}

export interface PointerMoveInputAction {
  readonly device: 'pointer';
  readonly type: 'pointerMove';
  readonly coordinateSpace: 'viewport';
  readonly x: number;
  readonly y: number;
}

export interface PointerButtonInputAction {
  readonly device: 'pointer';
  readonly type: 'pointerDown' | 'pointerUp';
  readonly button: PointerButton;
}

export interface WheelInputAction {
  readonly device: 'wheel';
  readonly type: 'scroll';
  readonly coordinateSpace: 'viewport';
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
}

export type InputAction =
  | PhysicalKeyInputAction
  | TypedCharacterInputAction
  | PointerMoveInputAction
  | PointerButtonInputAction
  | WheelInputAction;

export interface InputTick {
  readonly actions: readonly InputAction[];
  readonly durationMs: number;
}

export interface InputProgram {
  readonly id: string;
  readonly ticks: readonly InputTick[];
}

export function viewportPoint(x: number, y: number): ViewportPoint {
  return { coordinateSpace: 'viewport', x, y };
}

export function keyDown(key: string): PhysicalKeyInputAction {
  return { device: 'key', kind: 'physicalKey', type: 'keyDown', key };
}

export function keyUp(key: string): PhysicalKeyInputAction {
  return { device: 'key', kind: 'physicalKey', type: 'keyUp', key };
}

export function typedCharacterDown(
  character: string,
): TypedCharacterInputAction {
  return {
    device: 'key',
    kind: 'typedCharacter',
    type: 'keyDown',
    character,
  };
}

export function typedCharacterUp(character: string): TypedCharacterInputAction {
  return {
    device: 'key',
    kind: 'typedCharacter',
    type: 'keyUp',
    character,
  };
}

export function pointerMove(point: ViewportPoint): PointerMoveInputAction {
  return {
    device: 'pointer',
    type: 'pointerMove',
    coordinateSpace: point.coordinateSpace,
    x: point.x,
    y: point.y,
  };
}

export function pointerDown(button: PointerButton): PointerButtonInputAction {
  return { device: 'pointer', type: 'pointerDown', button };
}

export function pointerUp(button: PointerButton): PointerButtonInputAction {
  return { device: 'pointer', type: 'pointerUp', button };
}

export function wheelScroll(
  point: ViewportPoint,
  deltaX: number,
  deltaY: number,
): WheelInputAction {
  return {
    device: 'wheel',
    type: 'scroll',
    coordinateSpace: point.coordinateSpace,
    x: point.x,
    y: point.y,
    deltaX,
    deltaY,
  };
}

export function inputTick(
  actions: readonly InputAction[],
  durationMs = 0,
): InputTick {
  return { actions: [...actions], durationMs };
}

export function waitTick(durationMs: number): InputTick {
  return inputTick([], durationMs);
}

function validateViewportCoordinates(
  action: Readonly<{
    coordinateSpace: unknown;
    x: number;
    y: number;
  }>,
): void {
  if (action.coordinateSpace !== 'viewport') {
    throw new Error('Input action requires viewport coordinate space');
  }
  if (
    !Number.isSafeInteger(action.x) ||
    !Number.isSafeInteger(action.y) ||
    action.x < 0 ||
    action.y < 0
  ) {
    throw new Error('Viewport coordinates must be non-negative safe integers');
  }
}

function validateDuration(durationMs: number): void {
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) {
    throw new Error('Input tick duration must be a non-negative safe integer');
  }
}

function validatePointerButton(button: PointerButton): void {
  if (button !== 'left' && button !== 'middle' && button !== 'right') {
    throw new Error(`Unsupported pointer button ${JSON.stringify(button)}`);
  }
}

type KeyInputAction = PhysicalKeyInputAction | TypedCharacterInputAction;

function validateTypedCharacter(character: string): void {
  const codePoints = [...character];
  const codePoint = character.codePointAt(0);
  if (
    codePoints.length !== 1 ||
    codePoint === undefined ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    throw new Error(
      'Typed character must contain exactly one Unicode code point',
    );
  }
}

function invalidInputAction(tickIndex: number, reason: string): never {
  throw new Error(`Invalid input action in tick ${tickIndex}: ${reason}`);
}

function validateActionShape(action: InputAction, tickIndex: number): void {
  const value: unknown = action;
  if (value === null || typeof value !== 'object') {
    invalidInputAction(tickIndex, 'action must be an object');
  }
  const candidate = value as Readonly<Record<string, unknown>>;
  const device = candidate.device;

  if (device === 'key') {
    if (candidate.type !== 'keyDown' && candidate.type !== 'keyUp') {
      invalidInputAction(tickIndex, 'key type must be keyDown or keyUp');
    }
    if (candidate.kind === 'physicalKey') {
      if (typeof candidate.key !== 'string') {
        invalidInputAction(tickIndex, 'physicalKey requires a key field');
      }
      if (candidate.key.trim().length === 0) {
        throw new Error('Physical key must be a non-whitespace string');
      }
      return;
    }
    if (candidate.kind === 'typedCharacter') {
      if (typeof candidate.character !== 'string') {
        invalidInputAction(
          tickIndex,
          'typedCharacter requires a character field',
        );
      }
      validateTypedCharacter(candidate.character);
      return;
    }
    invalidInputAction(
      tickIndex,
      'key kind must be physicalKey or typedCharacter',
    );
  }

  if (device === 'pointer') {
    if (candidate.type === 'pointerMove') {
      if (
        candidate.coordinateSpace === undefined ||
        typeof candidate.x !== 'number' ||
        typeof candidate.y !== 'number'
      ) {
        invalidInputAction(
          tickIndex,
          'pointerMove requires coordinateSpace, x, and y fields',
        );
      }
      validateViewportCoordinates({
        coordinateSpace: candidate.coordinateSpace,
        x: candidate.x,
        y: candidate.y,
      });
      return;
    }
    if (candidate.type === 'pointerDown' || candidate.type === 'pointerUp') {
      if (typeof candidate.button !== 'string') {
        invalidInputAction(
          tickIndex,
          `${candidate.type} requires a button field`,
        );
      }
      validatePointerButton(candidate.button as PointerButton);
      return;
    }
    invalidInputAction(
      tickIndex,
      'pointer type must be pointerMove, pointerDown, or pointerUp',
    );
  }

  if (device === 'wheel') {
    if (candidate.type !== 'scroll') {
      invalidInputAction(tickIndex, 'wheel type must be scroll');
    }
    if (
      candidate.coordinateSpace === undefined ||
      typeof candidate.x !== 'number' ||
      typeof candidate.y !== 'number' ||
      typeof candidate.deltaX !== 'number' ||
      typeof candidate.deltaY !== 'number'
    ) {
      invalidInputAction(
        tickIndex,
        'scroll requires coordinateSpace, x, y, deltaX, and deltaY fields',
      );
    }
    validateViewportCoordinates({
      coordinateSpace: candidate.coordinateSpace,
      x: candidate.x,
      y: candidate.y,
    });
    if (
      !Number.isSafeInteger(candidate.deltaX) ||
      !Number.isSafeInteger(candidate.deltaY)
    ) {
      throw new Error('Wheel deltas must be signed safe integers');
    }
    if (candidate.deltaX === 0 && candidate.deltaY === 0) {
      throw new Error('Wheel deltas cannot both be zero');
    }
    return;
  }

  invalidInputAction(tickIndex, 'device must be key, pointer, or wheel');
}

function keyIdentity(action: KeyInputAction): string {
  if (action.kind === 'typedCharacter') {
    return `typed:${action.character}`;
  }
  const key = /^[A-Za-z0-9]$/.test(action.key)
    ? action.key.toLowerCase()
    : action.key;
  return `physical:${key}`;
}

function keyLabel(action: KeyInputAction): string {
  return action.kind === 'physicalKey' ? action.key : action.character;
}

function validateProgram(
  id: string,
  ticks: readonly InputTick[],
  requireReleased: boolean,
): void {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Input program id must be non-whitespace');
  }
  if (ticks.length === 0) {
    throw new Error('Input program requires at least one tick');
  }

  const pressedKeys = new Map<string, string>();
  const pressedButtons = new Set<PointerButton>();
  let hasDeviceAction = false;

  for (const [tickIndex, tick] of ticks.entries()) {
    validateDuration(tick.durationMs);
    if (tick.actions.length === 0) {
      if (tick.durationMs === 0) {
        throw new Error(
          `Tick ${tickIndex} actionless tick requires a positive duration`,
        );
      }
      continue;
    }

    hasDeviceAction = true;
    for (const action of tick.actions) {
      validateActionShape(action, tickIndex);
    }

    const devices = new Set<InputAction['device']>();
    for (const action of tick.actions) {
      if (devices.has(action.device)) {
        throw new Error(
          `Tick ${tickIndex} contains two actions for the ${action.device} device`,
        );
      }
      devices.add(action.device);

      if (action.device === 'key') {
        const identity = keyIdentity(action);
        const label = keyLabel(action);
        if (action.type === 'keyDown') {
          if (pressedKeys.has(identity)) {
            throw new Error(`Key already down: ${label}`);
          }
          pressedKeys.set(identity, label);
        } else if (action.type === 'keyUp') {
          if (!pressedKeys.has(identity)) {
            throw new Error(`Key is not down: ${label}`);
          }
          pressedKeys.delete(identity);
        } else {
          invalidInputAction(tickIndex, 'key type must be keyDown or keyUp');
        }
        continue;
      }

      if (action.device === 'pointer') {
        if (action.type === 'pointerMove') {
          continue;
        }

        if (action.type === 'pointerDown') {
          if (pressedButtons.has(action.button)) {
            throw new Error(`Pointer button already down: ${action.button}`);
          }
          pressedButtons.add(action.button);
        } else if (action.type === 'pointerUp') {
          if (!pressedButtons.has(action.button)) {
            throw new Error(`Pointer button is not down: ${action.button}`);
          }
          pressedButtons.delete(action.button);
        } else {
          invalidInputAction(
            tickIndex,
            'pointer type must be pointerMove, pointerDown, or pointerUp',
          );
        }
        continue;
      }

      if (action.device === 'wheel') {
        continue;
      }
      invalidInputAction(tickIndex, 'device must be key, pointer, or wheel');
    }
  }

  if (!hasDeviceAction) {
    throw new Error('Input program requires at least one device action');
  }

  if (requireReleased) {
    const heldKey = pressedKeys.values().next().value;
    if (heldKey !== undefined) {
      throw new Error(`Key still down at program end: ${heldKey}`);
    }
    const heldButton = pressedButtons.values().next().value;
    if (heldButton !== undefined) {
      throw new Error(
        `Pointer button still down at program end: ${heldButton}`,
      );
    }
  }
}

function copyInputProgram(
  id: string,
  ticks: readonly InputTick[],
): InputProgram {
  return {
    id,
    ticks: ticks.map((tick) => ({
      actions: [...tick.actions],
      durationMs: tick.durationMs,
    })),
  };
}

export function createInputProgram(
  id: string,
  ticks: readonly InputTick[],
): InputProgram {
  validateProgram(id, ticks, true);
  return copyInputProgram(id, ticks);
}

/** Canonical program prefix whose depressed sources are transport-owned. */
export function createHeldInputProgramPrefix(
  id: string,
  ticks: readonly InputTick[],
): InputProgram {
  validateProgram(id, ticks, false);
  return copyInputProgram(id, ticks);
}

export function requiredCapabilities(
  program: InputProgram,
): readonly InputCapability[] {
  let hasPointer = false;
  let hasKeyboard = false;
  let hasWheel = false;

  for (const tick of program.ticks) {
    for (const action of tick.actions) {
      hasPointer ||= action.device === 'pointer';
      hasKeyboard ||= action.device === 'key';
      hasWheel ||= action.device === 'wheel';
    }
  }

  const capabilities: InputCapability[] = [];
  if (hasPointer) capabilities.push('pointer');
  if (hasKeyboard) capabilities.push('keyboard');
  if (hasWheel) capabilities.push('scrollWheel');
  return capabilities;
}
