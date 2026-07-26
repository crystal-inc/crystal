export const NATIVE_POINTER_PROTOCOL_VERSION = 1;

export const NATIVE_POINTER_ERROR_CODES = [
  "version-mismatch",
  "unsupported-capability",
  "invalid-request",
  "viewport-out-of-bounds",
  "missing-webview",
  "native-dispatch-failed",
  "cleanup-failed",
] as const;

export type NativePointerErrorCode =
  (typeof NATIVE_POINTER_ERROR_CODES)[number];
export type NativePointerCommand = "capabilities" | "perform" | "release_all";
export type NativePointerButton = "primary" | "auxiliary" | "secondary";

export interface NativePointerMoveAction {
  readonly type: "pointerMove";
  readonly x: number;
  readonly y: number;
}

export interface NativePointerButtonAction {
  readonly type: "pointerDown" | "pointerUp";
  readonly button: NativePointerButton;
}

export type NativePointerAction =
  | NativePointerMoveAction
  | NativePointerButtonAction;

export interface NativePointerTick {
  readonly durationMs: number;
  readonly actions: readonly NativePointerAction[];
}

export interface NativePointerProgramRequest {
  readonly protocolVersion: 1;
  readonly programId: string;
  readonly ticks: readonly NativePointerTick[];
}

export interface NativePointerCapabilities {
  readonly protocolVersion: 1;
  readonly platform: "macos";
  readonly coordinateSpace: "viewport-css-pixels";
  readonly supportedDevices: readonly ["pointer"];
}

export interface NativePointerPosition {
  readonly x: number;
  readonly y: number;
}

export interface NativePointerState {
  readonly position: NativePointerPosition | null;
  readonly pressedButtons: readonly NativePointerButton[];
}

export interface NativeClearedPointerState {
  readonly position: null;
  readonly pressedButtons: readonly [];
}

interface NativeCommandResult<
  FinalPointerState extends NativePointerState = NativePointerState,
> {
  readonly protocolVersion: 1;
  readonly executedEventCount: number;
  readonly elapsedDurationMs: number;
  readonly finalPointerState: FinalPointerState;
}

export interface NativePerformSuccess extends NativeCommandResult {
  readonly status: "success";
  readonly command: "perform";
  readonly programId: string;
  readonly nativeDispatchLog: readonly string[];
}

export interface NativeReleaseSuccess extends NativeCommandResult<NativeClearedPointerState> {
  readonly status: "success";
  readonly command: "release_all";
}

export interface NativePointerError extends NativeCommandResult {
  readonly status: "error";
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
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw new Error(
    `Invalid native pointer protocol value at ${path}: ${message}`,
  );
}

function record(value: unknown, path: string): UnknownRecord {
  if (!isRecord(value)) fail(path, "expected an object");
  return value;
}

function exactKeys(
  candidate: UnknownRecord,
  path: string,
  expected: readonly string[],
): void {
  const expectedKeys = new Set(expected);
  for (const key of Object.keys(candidate)) {
    if (!expectedKeys.has(key)) fail(`${path}.${key}`, "unexpected field");
  }
  for (const key of expected) {
    if (!Object.hasOwn(candidate, key)) fail(`${path}.${key}`, "missing field");
  }
}

function protocolVersion(value: unknown, path: string): 1 {
  if (value !== NATIVE_POINTER_PROTOCOL_VERSION) {
    fail(path, `expected protocol version ${NATIVE_POINTER_PROTOCOL_VERSION}`);
  }
  return NATIVE_POINTER_PROTOCOL_VERSION;
}

function nonBlankString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(path, "expected a non-whitespace string");
  }
  return value;
}

function nullableString(value: unknown, path: string): string | null {
  if (value === null) return null;
  return nonBlankString(value, path);
}

function nonBlankStrings(value: unknown, path: string): readonly string[] {
  if (!Array.isArray(value)) fail(path, "expected an array");
  return value.map((entry, index) =>
    nonBlankString(entry, `${path}[${index}]`),
  );
}

function nonNegativeSafeInteger(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    fail(path, "expected a non-negative safe integer");
  }
  return value;
}

function nullableIndex(value: unknown, path: string): number | null {
  if (value === null) return null;
  return nonNegativeSafeInteger(value, path);
}

function nativeButton(value: unknown, path: string): NativePointerButton {
  if (value !== "primary" && value !== "auxiliary" && value !== "secondary") {
    fail(path, "expected primary, auxiliary, or secondary");
  }
  return value;
}

function nativeAction(value: unknown, path: string): NativePointerAction {
  const candidate = record(value, path);
  if (candidate.type === "pointerMove") {
    exactKeys(candidate, path, ["type", "x", "y"]);
    return {
      type: "pointerMove",
      x: nonNegativeSafeInteger(candidate.x, `${path}.x`),
      y: nonNegativeSafeInteger(candidate.y, `${path}.y`),
    };
  }
  if (candidate.type === "pointerDown" || candidate.type === "pointerUp") {
    exactKeys(candidate, path, ["type", "button"]);
    return {
      type: candidate.type,
      button: nativeButton(candidate.button, `${path}.button`),
    };
  }
  fail(`${path}.type`, "expected pointerMove, pointerDown, or pointerUp");
}

function nativeTick(value: unknown, path: string): NativePointerTick {
  const candidate = record(value, path);
  exactKeys(candidate, path, ["durationMs", "actions"]);
  const durationMs = nonNegativeSafeInteger(
    candidate.durationMs,
    `${path}.durationMs`,
  );
  if (!Array.isArray(candidate.actions)) {
    fail(`${path}.actions`, "expected an array");
  }
  if (candidate.actions.length > 1) {
    fail(`${path}.actions`, "expected at most one pointer action");
  }
  if (candidate.actions.length === 0 && durationMs === 0) {
    fail(path, "an actionless tick requires a positive duration");
  }
  return {
    durationMs,
    actions: candidate.actions.map((action, actionIndex) =>
      nativeAction(action, `${path}.actions[${actionIndex}]`),
    ),
  };
}

function validatePointerTransitions(ticks: readonly NativePointerTick[]): void {
  const pressedButtons = new Set<NativePointerButton>();
  let actionCount = 0;
  for (const [tickIndex, tick] of ticks.entries()) {
    for (const [actionIndex, action] of tick.actions.entries()) {
      actionCount += 1;
      if (action.type === "pointerMove") continue;
      const path = `request.ticks[${tickIndex}].actions[${actionIndex}].button`;
      if (action.type === "pointerDown") {
        if (pressedButtons.has(action.button)) {
          fail(path, `${action.button} is already pressed`);
        }
        pressedButtons.add(action.button);
      } else {
        if (!pressedButtons.has(action.button)) {
          fail(path, `${action.button} is not pressed`);
        }
        pressedButtons.delete(action.button);
      }
    }
  }
  if (actionCount === 0) {
    fail("request.ticks", "expected at least one pointer action");
  }
  const heldButton = pressedButtons.values().next().value;
  if (heldButton !== undefined) {
    fail("request.ticks", `${heldButton} remains pressed at program end`);
  }
}

export function parseNativePointerProgramRequest(
  value: unknown,
): NativePointerProgramRequest {
  const candidate = record(value, "request");
  exactKeys(candidate, "request", ["protocolVersion", "programId", "ticks"]);
  protocolVersion(candidate.protocolVersion, "request.protocolVersion");
  const programId = nonBlankString(candidate.programId, "request.programId");
  if (!Array.isArray(candidate.ticks)) {
    fail("request.ticks", "expected an array");
  }
  if (candidate.ticks.length === 0) {
    fail("request.ticks", "expected at least one tick");
  }
  const ticks = candidate.ticks.map((tick, tickIndex) =>
    nativeTick(tick, `request.ticks[${tickIndex}]`),
  );
  validatePointerTransitions(ticks);
  return {
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    programId,
    ticks,
  };
}

export function parseNativePointerCapabilities(
  value: unknown,
): NativePointerCapabilities {
  const candidate = record(value, "capabilities");
  exactKeys(candidate, "capabilities", [
    "protocolVersion",
    "platform",
    "coordinateSpace",
    "supportedDevices",
  ]);
  protocolVersion(candidate.protocolVersion, "capabilities.protocolVersion");
  if (candidate.platform !== "macos") {
    fail("capabilities.platform", "expected macos");
  }
  if (candidate.coordinateSpace !== "viewport-css-pixels") {
    fail("capabilities.coordinateSpace", "expected viewport-css-pixels");
  }
  if (
    !Array.isArray(candidate.supportedDevices) ||
    candidate.supportedDevices.length !== 1 ||
    candidate.supportedDevices[0] !== "pointer"
  ) {
    fail("capabilities.supportedDevices", 'expected exactly ["pointer"]');
  }
  return {
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    platform: "macos",
    coordinateSpace: "viewport-css-pixels",
    supportedDevices: ["pointer"],
  };
}

function pointerPosition(
  value: unknown,
  path: string,
): NativePointerPosition | null {
  if (value === null) return null;
  const candidate = record(value, path);
  exactKeys(candidate, path, ["x", "y"]);
  return {
    x: nonNegativeSafeInteger(candidate.x, `${path}.x`),
    y: nonNegativeSafeInteger(candidate.y, `${path}.y`),
  };
}

function pointerState(value: unknown, path: string): NativePointerState {
  const candidate = record(value, path);
  exactKeys(candidate, path, ["position", "pressedButtons"]);
  if (!Array.isArray(candidate.pressedButtons)) {
    fail(`${path}.pressedButtons`, "expected an array");
  }
  const pressedButtons = candidate.pressedButtons.map((button, buttonIndex) =>
    nativeButton(button, `${path}.pressedButtons[${buttonIndex}]`),
  );
  if (new Set(pressedButtons).size !== pressedButtons.length) {
    fail(`${path}.pressedButtons`, "expected unique buttons");
  }
  return {
    position: pointerPosition(candidate.position, `${path}.position`),
    pressedButtons,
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
  const candidate = record(value, "perform");
  exactKeys(candidate, "perform", [
    "status",
    "protocolVersion",
    "command",
    "programId",
    "executedEventCount",
    "elapsedDurationMs",
    "finalPointerState",
    "nativeDispatchLog",
  ]);
  if (candidate.status !== "success") {
    fail("perform.status", "expected success");
  }
  if (candidate.command !== "perform") {
    fail("perform.command", "expected perform");
  }
  return {
    status: "success",
    command: "perform",
    programId: nonBlankString(candidate.programId, "perform.programId"),
    nativeDispatchLog: nonBlankStrings(
      candidate.nativeDispatchLog,
      "perform.nativeDispatchLog",
    ),
    ...parseResultFields(candidate, "perform"),
  };
}

export function parseNativeReleaseSuccess(
  value: unknown,
): NativeReleaseSuccess {
  const candidate = record(value, "release");
  exactKeys(candidate, "release", [
    "status",
    "protocolVersion",
    "command",
    "executedEventCount",
    "elapsedDurationMs",
    "finalPointerState",
  ]);
  if (candidate.status !== "success") {
    fail("release.status", "expected success");
  }
  if (candidate.command !== "release_all") {
    fail("release.command", "expected release_all");
  }
  const result = parseResultFields(candidate, "release");
  if (
    result.finalPointerState.position !== null ||
    result.finalPointerState.pressedButtons.length !== 0
  ) {
    fail(
      "release.finalPointerState",
      "expected cleared position and pressed buttons",
    );
  }
  return {
    status: "success",
    command: "release_all",
    protocolVersion: result.protocolVersion,
    executedEventCount: result.executedEventCount,
    elapsedDurationMs: result.elapsedDurationMs,
    finalPointerState: {
      position: null,
      pressedButtons: [],
    },
  };
}

function nativeCommand(value: unknown, path: string): NativePointerCommand {
  if (
    value !== "capabilities" &&
    value !== "perform" &&
    value !== "release_all"
  ) {
    fail(path, "expected capabilities, perform, or release_all");
  }
  return value;
}

function nativeErrorCode(value: unknown, path: string): NativePointerErrorCode {
  for (const code of NATIVE_POINTER_ERROR_CODES) {
    if (value === code) return code;
  }
  fail(path, "expected a stable native pointer error code");
}

export function parseNativePointerError(value: unknown): NativePointerError {
  const candidate = record(value, "error");
  exactKeys(candidate, "error", [
    "status",
    "protocolVersion",
    "command",
    "code",
    "message",
    "programId",
    "tickIndex",
    "actionIndex",
    "platformReason",
    "executedEventCount",
    "elapsedDurationMs",
    "finalPointerState",
  ]);
  if (candidate.status !== "error") {
    fail("error.status", "expected error");
  }
  return {
    status: "error",
    command: nativeCommand(candidate.command, "error.command"),
    code: nativeErrorCode(candidate.code, "error.code"),
    message: nonBlankString(candidate.message, "error.message"),
    programId: nullableString(candidate.programId, "error.programId"),
    tickIndex: nullableIndex(candidate.tickIndex, "error.tickIndex"),
    actionIndex: nullableIndex(candidate.actionIndex, "error.actionIndex"),
    platformReason: nullableString(
      candidate.platformReason,
      "error.platformReason",
    ),
    ...parseResultFields(candidate, "error"),
  };
}
