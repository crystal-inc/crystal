export const NATIVE_POINTER_PROTOCOL_VERSION = 5;
export const NATIVE_SCROLL_DELTA_RANGE = [
  -2_147_483_647, 2_147_483_647,
] as const;

export const NATIVE_POINTER_ERROR_CODES = [
  'version-mismatch',
  'unsupported-capability',
  'invalid-request',
  'viewport-out-of-bounds',
  'missing-webview',
  'native-dispatch-failed',
  'cleanup-failed',
] as const;

export type NativePointerErrorCode =
  (typeof NATIVE_POINTER_ERROR_CODES)[number];
export type NativePointerCommand = 'capabilities' | 'perform' | 'release_all';
export type NativePointerButton = 'primary' | 'auxiliary' | 'secondary';
export type NativePointerModifier = 'shift' | 'control' | 'alt' | 'meta';
export type NativePointerKey = 'escape' | 'tab' | 'c' | 'v' | 'x' | 'z';
export type NativePointerCoordinateSpace =
  | 'viewport-css-pixels'
  | 'screen-points';

export interface NativePointerMoveAction {
  readonly type: 'pointerMove';
  readonly x: number;
  readonly y: number;
}

export interface NativePointerButtonAction {
  readonly type: 'pointerDown' | 'pointerUp';
  readonly button: NativePointerButton;
}

export interface NativePointerModifierAction {
  readonly type: 'modifierDown' | 'modifierUp';
  readonly modifier: NativePointerModifier;
}

export interface NativePointerKeyAction {
  readonly type: 'keyDown' | 'keyUp';
  readonly key: NativePointerKey;
}

export interface NativePointerScrollAction {
  readonly type: 'scroll';
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
}

export type NativePointerAction =
  | NativePointerMoveAction
  | NativePointerButtonAction
  | NativePointerModifierAction
  | NativePointerKeyAction
  | NativePointerScrollAction;

export interface NativePointerTick {
  readonly durationMs: number;
  readonly actions: readonly NativePointerAction[];
}

export interface NativePointerProgramRequest {
  readonly protocolVersion: 5;
  readonly coordinateSpace: NativePointerCoordinateSpace;
  readonly programId: string;
  readonly ticks: readonly NativePointerTick[];
}

export interface NativePointerCapabilities {
  readonly protocolVersion: 5;
  readonly platform: 'macos';
  readonly supportedCoordinateSpaces: readonly [
    'viewport-css-pixels',
    'screen-points',
  ];
  readonly supportedDevices: readonly [
    'pointer',
    'modifier-state',
    'physical-key',
    'scroll-wheel',
  ];
  readonly scrollDeltaRange: typeof NATIVE_SCROLL_DELTA_RANGE;
}

export interface NativePointerPosition {
  readonly x: number;
  readonly y: number;
}

export interface NativePointerState {
  readonly position: NativePointerPosition | null;
  readonly pressedButtons: readonly NativePointerButton[];
  readonly pressedModifiers: readonly NativePointerModifier[];
  readonly pressedKeys: readonly NativePointerKey[];
}

export interface NativeClearedPointerState {
  readonly position: null;
  readonly pressedButtons: readonly [];
  readonly pressedModifiers: readonly [];
  readonly pressedKeys: readonly [];
}

interface NativeCommandResult<
  FinalPointerState extends NativePointerState = NativePointerState,
> {
  readonly protocolVersion: 5;
  readonly executedEventCount: number;
  readonly elapsedDurationMs: number;
  readonly finalPointerState: FinalPointerState;
}

export interface NativePerformSuccess extends NativeCommandResult {
  readonly status: 'success';
  readonly command: 'perform';
  readonly programId: string;
  readonly nativeDispatchLog: readonly string[];
}

export interface NativeReleaseSuccess extends NativeCommandResult<NativeClearedPointerState> {
  readonly status: 'success';
  readonly command: 'release_all';
}

export interface NativePointerError extends NativeCommandResult {
  readonly status: 'error';
  readonly command: NativePointerCommand;
  readonly code: NativePointerErrorCode;
  readonly message: string;
  readonly programId: string | null;
  readonly tickIndex: number | null;
  readonly actionIndex: number | null;
  readonly platformReason: string | null;
}

type UnknownRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw new Error(
    `Invalid native pointer protocol value at ${path}: ${message}`,
  );
}

function record(value: unknown, path: string): UnknownRecord {
  if (!isRecord(value)) fail(path, 'expected an object');
  return value;
}

function exactKeys(
  candidate: UnknownRecord,
  path: string,
  expected: readonly string[],
): void {
  const expectedKeys = new Set(expected);
  for (const key of Object.keys(candidate)) {
    if (!expectedKeys.has(key)) fail(`${path}.${key}`, 'unexpected field');
  }
  for (const key of expected) {
    if (!Object.hasOwn(candidate, key)) fail(`${path}.${key}`, 'missing field');
  }
}

function protocolVersion(value: unknown, path: string): 5 {
  if (value !== NATIVE_POINTER_PROTOCOL_VERSION) {
    fail(path, `expected protocol version ${NATIVE_POINTER_PROTOCOL_VERSION}`);
  }
  return NATIVE_POINTER_PROTOCOL_VERSION;
}

function coordinateSpace(
  value: unknown,
  path: string,
): NativePointerCoordinateSpace {
  if (value !== 'viewport-css-pixels' && value !== 'screen-points') {
    fail(path, 'expected viewport-css-pixels or screen-points');
  }
  return value;
}

function nonBlankString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(path, 'expected a non-whitespace string');
  }
  return value;
}

function nullableString(value: unknown, path: string): string | null {
  if (value === null) return null;
  return nonBlankString(value, path);
}

function nonBlankStrings(value: unknown, path: string): readonly string[] {
  if (!Array.isArray(value)) fail(path, 'expected an array');
  return value.map((entry, index) =>
    nonBlankString(entry, `${path}[${index}]`),
  );
}

function nonNegativeSafeInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(path, 'expected a non-negative safe integer');
  }
  return value;
}

function nullableIndex(value: unknown, path: string): number | null {
  if (value === null) return null;
  return nonNegativeSafeInteger(value, path);
}

function nativeButton(value: unknown, path: string): NativePointerButton {
  if (value !== 'primary' && value !== 'auxiliary' && value !== 'secondary') {
    fail(path, 'expected primary, auxiliary, or secondary');
  }
  return value;
}

function nativeModifier(value: unknown, path: string): NativePointerModifier {
  if (
    value !== 'shift' &&
    value !== 'control' &&
    value !== 'alt' &&
    value !== 'meta'
  ) {
    fail(path, 'expected shift, control, alt, or meta');
  }
  return value;
}

function nativeKey(value: unknown, path: string): NativePointerKey {
  if (
    value !== 'escape' &&
    value !== 'tab' &&
    value !== 'c' &&
    value !== 'v' &&
    value !== 'x' &&
    value !== 'z'
  ) {
    fail(path, 'expected escape, tab, c, v, x, or z');
  }
  return value;
}

function scrollDelta(value: unknown, path: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    Math.abs(value) > NATIVE_SCROLL_DELTA_RANGE[1]
  )
    fail(path, 'expected a scroll delta within [-2147483647, 2147483647]');
  return value;
}

function nativeAction(value: unknown, path: string): NativePointerAction {
  const candidate = record(value, path);
  if (candidate.type === 'pointerMove') {
    exactKeys(candidate, path, ['type', 'x', 'y']);
    return {
      type: 'pointerMove',
      x: nonNegativeSafeInteger(candidate.x, `${path}.x`),
      y: nonNegativeSafeInteger(candidate.y, `${path}.y`),
    };
  }
  if (candidate.type === 'scroll') {
    exactKeys(candidate, path, ['type', 'x', 'y', 'deltaX', 'deltaY']);
    const deltaX = scrollDelta(candidate.deltaX, `${path}.deltaX`);
    const deltaY = scrollDelta(candidate.deltaY, `${path}.deltaY`);
    if (deltaX === 0 && deltaY === 0)
      fail(path, 'scroll requires a nonzero delta');
    return {
      type: 'scroll',
      x: nonNegativeSafeInteger(candidate.x, `${path}.x`),
      y: nonNegativeSafeInteger(candidate.y, `${path}.y`),
      deltaX,
      deltaY,
    };
  }
  if (candidate.type === 'pointerDown' || candidate.type === 'pointerUp') {
    exactKeys(candidate, path, ['type', 'button']);
    return {
      type: candidate.type,
      button: nativeButton(candidate.button, `${path}.button`),
    };
  }
  if (candidate.type === 'modifierDown' || candidate.type === 'modifierUp') {
    exactKeys(candidate, path, ['type', 'modifier']);
    return {
      type: candidate.type,
      modifier: nativeModifier(candidate.modifier, `${path}.modifier`),
    };
  }
  if (candidate.type === 'keyDown' || candidate.type === 'keyUp') {
    exactKeys(candidate, path, ['type', 'key']);
    return {
      type: candidate.type,
      key: nativeKey(candidate.key, `${path}.key`),
    };
  }
  fail(
    `${path}.type`,
    'expected pointerMove, pointerDown, pointerUp, modifierDown, modifierUp, keyDown, keyUp, or scroll',
  );
}

function nativeTick(value: unknown, path: string): NativePointerTick {
  const candidate = record(value, path);
  exactKeys(candidate, path, ['durationMs', 'actions']);
  const durationMs = nonNegativeSafeInteger(
    candidate.durationMs,
    `${path}.durationMs`,
  );
  if (!Array.isArray(candidate.actions)) {
    fail(`${path}.actions`, 'expected an array');
  }
  if (candidate.actions.length > 1) {
    fail(`${path}.actions`, 'expected at most one native input action');
  }
  if (candidate.actions.length === 0 && durationMs === 0) {
    fail(path, 'an actionless tick requires a positive duration');
  }
  return {
    durationMs,
    actions: candidate.actions.map((action, actionIndex) =>
      nativeAction(action, `${path}.actions[${actionIndex}]`),
    ),
  };
}

function validatePointerTransitions(
  ticks: readonly NativePointerTick[],
  requireReleased: boolean,
): void {
  const pressedButtons = new Set<NativePointerButton>();
  const pressedModifiers = new Set<NativePointerModifier>();
  const pressedKeys = new Set<NativePointerKey>();
  let actionCount = 0;
  for (const [tickIndex, tick] of ticks.entries()) {
    for (const [actionIndex, action] of tick.actions.entries()) {
      actionCount += 1;
      if (action.type === 'pointerMove' || action.type === 'scroll') {
        continue;
      }
      if (action.type === 'modifierDown' || action.type === 'modifierUp') {
        const path = `request.ticks[${tickIndex}].actions[${actionIndex}].modifier`;
        if (action.type === 'modifierDown') {
          if (pressedModifiers.has(action.modifier)) {
            fail(path, `${action.modifier} is already pressed`);
          }
          pressedModifiers.add(action.modifier);
        } else {
          if (!pressedModifiers.has(action.modifier)) {
            fail(path, `${action.modifier} is not pressed`);
          }
          pressedModifiers.delete(action.modifier);
        }
        continue;
      }
      if (action.type === 'keyDown' || action.type === 'keyUp') {
        const path = `request.ticks[${tickIndex}].actions[${actionIndex}].key`;
        if (action.type === 'keyDown') {
          if (pressedKeys.has(action.key)) {
            fail(path, `${action.key} is already pressed`);
          }
          pressedKeys.add(action.key);
        } else {
          if (!pressedKeys.has(action.key)) {
            fail(path, `${action.key} is not pressed`);
          }
          pressedKeys.delete(action.key);
        }
        continue;
      }
      const path = `request.ticks[${tickIndex}].actions[${actionIndex}].button`;
      if (action.type === 'pointerDown') {
        if (pressedButtons.has(action.button)) {
          fail(path, `${action.button} is already pressed`);
        }
        pressedButtons.add(action.button);
        continue;
      }
      if (action.type === 'pointerUp') {
        if (!pressedButtons.has(action.button)) {
          fail(path, `${action.button} is not pressed`);
        }
        pressedButtons.delete(action.button);
      }
    }
  }
  if (actionCount === 0) {
    fail('request.ticks', 'expected at least one native input action');
  }
  if (requireReleased) {
    const heldButton = pressedButtons.values().next().value;
    if (heldButton !== undefined) {
      fail('request.ticks', `${heldButton} remains pressed at program end`);
    }
    const heldModifier = pressedModifiers.values().next().value;
    if (heldModifier !== undefined) {
      fail('request.ticks', `${heldModifier} remains pressed at program end`);
    }
    const heldKey = pressedKeys.values().next().value;
    if (heldKey !== undefined) {
      fail('request.ticks', `${heldKey} remains pressed at program end`);
    }
  }
}

function parsePointerProgramRequest(
  value: unknown,
  requireReleased: boolean,
): NativePointerProgramRequest {
  const candidate = record(value, 'request');
  exactKeys(candidate, 'request', [
    'protocolVersion',
    'coordinateSpace',
    'programId',
    'ticks',
  ]);
  protocolVersion(candidate.protocolVersion, 'request.protocolVersion');
  const parsedCoordinateSpace = coordinateSpace(
    candidate.coordinateSpace,
    'request.coordinateSpace',
  );
  const programId = nonBlankString(candidate.programId, 'request.programId');
  if (!Array.isArray(candidate.ticks)) {
    fail('request.ticks', 'expected an array');
  }
  if (candidate.ticks.length === 0) {
    fail('request.ticks', 'expected at least one tick');
  }
  const ticks = candidate.ticks.map((tick, tickIndex) =>
    nativeTick(tick, `request.ticks[${tickIndex}]`),
  );
  validatePointerTransitions(ticks, requireReleased);
  return {
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    coordinateSpace: parsedCoordinateSpace,
    programId,
    ticks,
  };
}

export function parseNativePointerProgramRequest(
  value: unknown,
): NativePointerProgramRequest {
  return parsePointerProgramRequest(value, true);
}

export function parseNativeHeldPointerProgramRequest(
  value: unknown,
): NativePointerProgramRequest {
  return parsePointerProgramRequest(value, false);
}

export function parseNativePointerCapabilities(
  value: unknown,
): NativePointerCapabilities {
  const candidate = record(value, 'capabilities');
  exactKeys(candidate, 'capabilities', [
    'protocolVersion',
    'platform',
    'supportedCoordinateSpaces',
    'supportedDevices',
    'scrollDeltaRange',
  ]);
  protocolVersion(candidate.protocolVersion, 'capabilities.protocolVersion');
  if (candidate.platform !== 'macos') {
    fail('capabilities.platform', 'expected macos');
  }
  if (
    !Array.isArray(candidate.supportedCoordinateSpaces) ||
    candidate.supportedCoordinateSpaces.length !== 2 ||
    candidate.supportedCoordinateSpaces[0] !== 'viewport-css-pixels' ||
    candidate.supportedCoordinateSpaces[1] !== 'screen-points'
  ) {
    fail(
      'capabilities.supportedCoordinateSpaces',
      'expected exactly ["viewport-css-pixels", "screen-points"]',
    );
  }
  if (
    !Array.isArray(candidate.supportedDevices) ||
    candidate.supportedDevices.length !== 4 ||
    candidate.supportedDevices[0] !== 'pointer' ||
    candidate.supportedDevices[1] !== 'modifier-state' ||
    candidate.supportedDevices[2] !== 'physical-key' ||
    candidate.supportedDevices[3] !== 'scroll-wheel'
  ) {
    fail(
      'capabilities.supportedDevices',
      'expected exactly ["pointer", "modifier-state", "physical-key", "scroll-wheel"]',
    );
  }
  if (
    !Array.isArray(candidate.scrollDeltaRange) ||
    candidate.scrollDeltaRange.length !== 2 ||
    candidate.scrollDeltaRange[0] !== NATIVE_SCROLL_DELTA_RANGE[0] ||
    candidate.scrollDeltaRange[1] !== NATIVE_SCROLL_DELTA_RANGE[1]
  ) {
    fail(
      'capabilities.scrollDeltaRange',
      'expected the physical pixel-scroll range [-2147483647, 2147483647]',
    );
  }
  return {
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    platform: 'macos',
    supportedCoordinateSpaces: ['viewport-css-pixels', 'screen-points'],
    supportedDevices: [
      'pointer',
      'modifier-state',
      'physical-key',
      'scroll-wheel',
    ],
    scrollDeltaRange: NATIVE_SCROLL_DELTA_RANGE,
  };
}

function pointerPosition(
  value: unknown,
  path: string,
): NativePointerPosition | null {
  if (value === null) return null;
  const candidate = record(value, path);
  exactKeys(candidate, path, ['x', 'y']);
  return {
    x: nonNegativeSafeInteger(candidate.x, `${path}.x`),
    y: nonNegativeSafeInteger(candidate.y, `${path}.y`),
  };
}

function pointerState(value: unknown, path: string): NativePointerState {
  const candidate = record(value, path);
  exactKeys(candidate, path, [
    'position',
    'pressedButtons',
    'pressedModifiers',
    'pressedKeys',
  ]);
  if (!Array.isArray(candidate.pressedButtons)) {
    fail(`${path}.pressedButtons`, 'expected an array');
  }
  const pressedButtons = candidate.pressedButtons.map((button, buttonIndex) =>
    nativeButton(button, `${path}.pressedButtons[${buttonIndex}]`),
  );
  if (new Set(pressedButtons).size !== pressedButtons.length) {
    fail(`${path}.pressedButtons`, 'expected unique buttons');
  }
  if (!Array.isArray(candidate.pressedModifiers)) {
    fail(`${path}.pressedModifiers`, 'expected an array');
  }
  const pressedModifiers = candidate.pressedModifiers.map(
    (modifier, modifierIndex) =>
      nativeModifier(modifier, `${path}.pressedModifiers[${modifierIndex}]`),
  );
  if (new Set(pressedModifiers).size !== pressedModifiers.length) {
    fail(`${path}.pressedModifiers`, 'expected unique modifiers');
  }
  if (!Array.isArray(candidate.pressedKeys)) {
    fail(`${path}.pressedKeys`, 'expected an array');
  }
  const pressedKeys = candidate.pressedKeys.map((key, keyIndex) =>
    nativeKey(key, `${path}.pressedKeys[${keyIndex}]`),
  );
  if (new Set(pressedKeys).size !== pressedKeys.length) {
    fail(`${path}.pressedKeys`, 'expected unique keys');
  }
  return {
    position: pointerPosition(candidate.position, `${path}.position`),
    pressedButtons,
    pressedModifiers,
    pressedKeys,
  };
}

function parseResultFields(
  candidate: UnknownRecord,
  path: string,
): NativeCommandResult {
  return {
    protocolVersion: protocolVersion(
      candidate.protocolVersion,
      `${path}.protocolVersion`,
    ),
    executedEventCount: nonNegativeSafeInteger(
      candidate.executedEventCount,
      `${path}.executedEventCount`,
    ),
    elapsedDurationMs: nonNegativeSafeInteger(
      candidate.elapsedDurationMs,
      `${path}.elapsedDurationMs`,
    ),
    finalPointerState: pointerState(
      candidate.finalPointerState,
      `${path}.finalPointerState`,
    ),
  };
}

export function parseNativePerformSuccess(
  value: unknown,
): NativePerformSuccess {
  const candidate = record(value, 'perform');
  exactKeys(candidate, 'perform', [
    'status',
    'protocolVersion',
    'command',
    'programId',
    'executedEventCount',
    'elapsedDurationMs',
    'finalPointerState',
    'nativeDispatchLog',
  ]);
  if (candidate.status !== 'success') {
    fail('perform.status', 'expected success');
  }
  if (candidate.command !== 'perform') {
    fail('perform.command', 'expected perform');
  }
  return {
    status: 'success',
    command: 'perform',
    programId: nonBlankString(candidate.programId, 'perform.programId'),
    nativeDispatchLog: nonBlankStrings(
      candidate.nativeDispatchLog,
      'perform.nativeDispatchLog',
    ),
    ...parseResultFields(candidate, 'perform'),
  };
}

export function parseNativeReleaseSuccess(
  value: unknown,
): NativeReleaseSuccess {
  const candidate = record(value, 'release');
  exactKeys(candidate, 'release', [
    'status',
    'protocolVersion',
    'command',
    'executedEventCount',
    'elapsedDurationMs',
    'finalPointerState',
  ]);
  if (candidate.status !== 'success') {
    fail('release.status', 'expected success');
  }
  if (candidate.command !== 'release_all') {
    fail('release.command', 'expected release_all');
  }
  const result = parseResultFields(candidate, 'release');
  if (
    result.finalPointerState.position !== null ||
    result.finalPointerState.pressedButtons.length !== 0 ||
    result.finalPointerState.pressedModifiers.length !== 0 ||
    result.finalPointerState.pressedKeys.length !== 0
  ) {
    fail(
      'release.finalPointerState',
      'expected cleared position, pressed buttons, pressed modifiers, and pressed keys',
    );
  }
  return {
    status: 'success',
    command: 'release_all',
    protocolVersion: result.protocolVersion,
    executedEventCount: result.executedEventCount,
    elapsedDurationMs: result.elapsedDurationMs,
    finalPointerState: {
      position: null,
      pressedButtons: [],
      pressedModifiers: [],
      pressedKeys: [],
    },
  };
}

function nativeCommand(value: unknown, path: string): NativePointerCommand {
  if (
    value !== 'capabilities' &&
    value !== 'perform' &&
    value !== 'release_all'
  ) {
    fail(path, 'expected capabilities, perform, or release_all');
  }
  return value;
}

function nativeErrorCode(value: unknown, path: string): NativePointerErrorCode {
  for (const code of NATIVE_POINTER_ERROR_CODES) {
    if (value === code) return code;
  }
  fail(path, 'expected a stable native pointer error code');
}

export function parseNativePointerError(value: unknown): NativePointerError {
  const candidate = record(value, 'error');
  exactKeys(candidate, 'error', [
    'status',
    'protocolVersion',
    'command',
    'code',
    'message',
    'programId',
    'tickIndex',
    'actionIndex',
    'platformReason',
    'executedEventCount',
    'elapsedDurationMs',
    'finalPointerState',
  ]);
  if (candidate.status !== 'error') {
    fail('error.status', 'expected error');
  }
  return {
    status: 'error',
    command: nativeCommand(candidate.command, 'error.command'),
    code: nativeErrorCode(candidate.code, 'error.code'),
    message: nonBlankString(candidate.message, 'error.message'),
    programId: nullableString(candidate.programId, 'error.programId'),
    tickIndex: nullableIndex(candidate.tickIndex, 'error.tickIndex'),
    actionIndex: nullableIndex(candidate.actionIndex, 'error.actionIndex'),
    platformReason: nullableString(
      candidate.platformReason,
      'error.platformReason',
    ),
    ...parseResultFields(candidate, 'error'),
  };
}
