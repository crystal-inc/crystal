import {
  createHeldInputProgramPrefix,
  createInputProgram,
  type InputAction,
  type InputProgram,
  type PointerButton,
  type TypedCharacterInputAction,
} from '../program.ts';

export interface W3cPauseAction {
  readonly type: 'pause';
  readonly duration: number;
}

export interface W3cKeyDownAction {
  readonly type: 'keyDown';
  readonly value: string;
}

export interface W3cKeyUpAction {
  readonly type: 'keyUp';
  readonly value: string;
}

export type W3cKeyAction = W3cKeyDownAction | W3cKeyUpAction;

export interface W3cPointerMoveAction {
  readonly type: 'pointerMove';
  readonly origin: 'viewport';
  readonly x: number;
  readonly y: number;
  readonly duration: number;
}

export type W3cPointerButton = 0 | 1 | 2;

export interface W3cPointerButtonAction {
  readonly type: 'pointerDown' | 'pointerUp';
  readonly button: W3cPointerButton;
}

export interface W3cWheelScrollAction {
  readonly type: 'scroll';
  readonly origin: 'viewport';
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly duration: number;
}

export interface W3cKeyInputSource {
  readonly type: 'key';
  readonly id: 'crystal-keyboard';
  readonly actions: readonly (W3cKeyAction | W3cPauseAction)[];
}

export interface W3cPointerInputSource {
  readonly type: 'pointer';
  readonly id: 'crystal-mouse';
  readonly parameters: Readonly<{ pointerType: 'mouse' }>;
  readonly actions: readonly (
    | W3cPointerMoveAction
    | W3cPointerButtonAction
    | W3cPauseAction
  )[];
}

export interface W3cWheelInputSource {
  readonly type: 'wheel';
  readonly id: 'crystal-wheel';
  readonly actions: readonly (W3cWheelScrollAction | W3cPauseAction)[];
}

export type W3cInputSource =
  | W3cKeyInputSource
  | W3cPointerInputSource
  | W3cWheelInputSource;

const W3C_NAMED_KEYS = new Map<string, string>([
  ['Alt', '\uE00A'],
  ['Control', '\uE009'],
  ['Meta', '\uE03D'],
  ['Shift', '\uE008'],
  ['Space', '\uE00D'],
  ['Enter', '\uE007'],
  ['Tab', '\uE004'],
  ['Escape', '\uE00C'],
  ['Backspace', '\uE003'],
  ['Delete', '\uE017'],
  ['ArrowLeft', '\uE012'],
  ['ArrowRight', '\uE014'],
  ['ArrowUp', '\uE013'],
  ['ArrowDown', '\uE015'],
  ['F2', '\uE032'],
]);

function encodePhysicalKey(key: string): string {
  const namedKey = W3C_NAMED_KEYS.get(key);
  if (namedKey !== undefined) return namedKey;
  if (/^[A-Za-z0-9]$/.test(key)) return key.toLowerCase();
  throw new Error(`Unsupported key ${JSON.stringify(key)}`);
}

function encodeTypedCharacter(action: TypedCharacterInputAction): string {
  const codePoints = [...action.character];
  const codePoint = action.character.codePointAt(0);
  if (
    codePoints.length !== 1 ||
    codePoint === undefined ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    throw new Error(
      'Typed character must contain exactly one Unicode code point',
    );
  }
  if (codePoint >= 0xe000 && codePoint <= 0xe05d) {
    throw new Error(
      'Reserved WebDriver private-use key cannot be a typed character',
    );
  }
  return action.character;
}

function encodeKeyAction(
  action: Extract<InputAction, Readonly<{ device: 'key' }>>,
): W3cKeyAction {
  return {
    type: action.type,
    value:
      action.kind === 'physicalKey'
        ? encodePhysicalKey(action.key)
        : encodeTypedCharacter(action),
  };
}

function encodePointerButton(button: PointerButton): W3cPointerButton {
  switch (button) {
    case 'left':
      return 0;
    case 'middle':
      return 1;
    case 'right':
      return 2;
  }
}

function pause(duration: number): W3cPauseAction {
  return { type: 'pause', duration };
}

function hasDurationBearingAction(actions: readonly InputAction[]): boolean {
  return actions.some(
    (action) =>
      action.device === 'wheel' ||
      (action.device === 'pointer' && action.type === 'pointerMove'),
  );
}

function encodeValidatedW3cInputProgram(
  validated: InputProgram,
): readonly W3cInputSource[] {
  const hasKey = validated.ticks.some((tick) =>
    tick.actions.some((action) => action.device === 'key'),
  );
  const hasPointer = validated.ticks.some((tick) =>
    tick.actions.some((action) => action.device === 'pointer'),
  );
  const hasWheel = validated.ticks.some((tick) =>
    tick.actions.some((action) => action.device === 'wheel'),
  );

  const keyActions: Array<W3cKeyAction | W3cPauseAction> = [];
  const pointerActions: Array<
    W3cPointerMoveAction | W3cPointerButtonAction | W3cPauseAction
  > = [];
  const wheelActions: Array<W3cWheelScrollAction | W3cPauseAction> = [];

  for (const tick of validated.ticks) {
    const keyAction = tick.actions.find(
      (action): action is Extract<InputAction, Readonly<{ device: 'key' }>> =>
        action.device === 'key',
    );
    const pointerAction = tick.actions.find(
      (
        action,
      ): action is Extract<InputAction, Readonly<{ device: 'pointer' }>> =>
        action.device === 'pointer',
    );
    const wheelAction = tick.actions.find(
      (action): action is Extract<InputAction, Readonly<{ device: 'wheel' }>> =>
        action.device === 'wheel',
    );
    const waitDuration = tick.actions.length === 0 ? tick.durationMs : 0;

    if (hasKey) {
      keyActions.push(
        keyAction === undefined
          ? pause(waitDuration)
          : encodeKeyAction(keyAction),
      );
    }

    if (hasPointer) {
      if (pointerAction?.type === 'pointerMove') {
        pointerActions.push({
          type: 'pointerMove',
          origin: 'viewport',
          x: pointerAction.x,
          y: pointerAction.y,
          duration: tick.durationMs,
        });
      } else if (pointerAction !== undefined) {
        pointerActions.push({
          type: pointerAction.type,
          button: encodePointerButton(pointerAction.button),
        });
      } else {
        pointerActions.push(pause(waitDuration));
      }
    }

    if (hasWheel) {
      if (wheelAction === undefined) {
        wheelActions.push(pause(waitDuration));
      } else {
        wheelActions.push({
          type: 'scroll',
          origin: 'viewport',
          x: wheelAction.x,
          y: wheelAction.y,
          deltaX: wheelAction.deltaX,
          deltaY: wheelAction.deltaY,
          duration: tick.durationMs,
        });
      }
    }

    if (
      tick.actions.length > 0 &&
      tick.durationMs > 0 &&
      !hasDurationBearingAction(tick.actions)
    ) {
      if (hasKey) keyActions.push(pause(tick.durationMs));
      if (hasPointer) pointerActions.push(pause(tick.durationMs));
      if (hasWheel) wheelActions.push(pause(tick.durationMs));
    }
  }

  const sources: W3cInputSource[] = [];
  if (hasKey) {
    sources.push({
      type: 'key',
      id: 'crystal-keyboard',
      actions: keyActions,
    });
  }
  if (hasPointer) {
    sources.push({
      type: 'pointer',
      id: 'crystal-mouse',
      parameters: { pointerType: 'mouse' },
      actions: pointerActions,
    });
  }
  if (hasWheel) {
    sources.push({
      type: 'wheel',
      id: 'crystal-wheel',
      actions: wheelActions,
    });
  }
  return sources;
}

export function encodeW3cInputProgram(
  program: InputProgram,
): readonly W3cInputSource[] {
  return encodeValidatedW3cInputProgram(
    createInputProgram(program.id, program.ticks),
  );
}

export function encodeW3cHeldInputProgram(
  program: InputProgram,
): readonly W3cInputSource[] {
  return encodeValidatedW3cInputProgram(
    createHeldInputProgramPrefix(program.id, program.ticks),
  );
}
