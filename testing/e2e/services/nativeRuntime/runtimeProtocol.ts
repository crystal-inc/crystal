export const NATIVE_RUNTIME_PROTOCOL_VERSION = 1;

export type NativeRuntimeAckCommand =
  | 'reload_main_webview'
  | 'activate_accessible_control'
  | 'scroll_accessible_control_into_view'
  | 'set_session_storage_item'
  | 'remove_session_storage_item';

export type NativeSessionStorageFaultCommand =
  | 'enable_session_storage_faults'
  | 'restore_session_storage_faults';

interface NativeRuntimeSuccess<Command extends string> {
  readonly status: 'success';
  readonly protocolVersion: 1;
  readonly command: Command;
}

export interface NativeRuntimeIdentity extends NativeRuntimeSuccess<'runtime_identity'> {
  readonly bootId: string;
}

export interface NativeRuntimeAck extends NativeRuntimeSuccess<NativeRuntimeAckCommand> {}

export interface NativeSessionStorageValue extends NativeRuntimeSuccess<'get_session_storage_item'> {
  readonly key: string;
  readonly value: string | null;
}

export interface NativeSessionStorageFaults extends NativeRuntimeSuccess<NativeSessionStorageFaultCommand> {
  readonly read: boolean;
  readonly write: boolean;
}

export interface NativeSessionStorageKeyRequest {
  readonly key: string;
}

export interface NativeSessionStorageItemRequest extends NativeSessionStorageKeyRequest {
  readonly value: string;
}

export interface NativeSessionStorageFaultRequest {
  readonly read: boolean;
  readonly write: boolean;
}

export interface NativeAccessibleTextInputMutation {
  readonly name: string;
  readonly value: string;
}

export interface NativeAccessibleControlNameRequest {
  readonly controlName: string;
}

export interface NativeAccessibleControlScrollRequest extends NativeAccessibleControlNameRequest {
  readonly x: number;
  readonly y: number;
}

export interface NativeAccessibleControlActivationRequest {
  readonly controlName: string;
  readonly textInput: NativeAccessibleTextInputMutation | null;
}

export interface NativeAccessibleControlValue extends NativeRuntimeSuccess<'read_accessible_control_value'> {
  readonly controlName: string;
  readonly value: string;
}

type UnknownRecord = Readonly<Record<string, unknown>>;

function fail(path: string, message: string): never {
  throw new Error(
    `Invalid native runtime protocol value at ${path}: ${message}`,
  );
}

function record(value: unknown, path: string): UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(path, 'expected an object');
  }
  return value as UnknownRecord;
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

function nonBlankString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(path, 'expected a non-whitespace string');
  }
  return value;
}

function rawString(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'expected a string');
  return value;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'expected a boolean');
  return value;
}

function finiteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(path, 'expected a finite number');
  }
  return value;
}

function successBase<Command extends string>(
  candidate: UnknownRecord,
  path: string,
  command: Command,
): NativeRuntimeSuccess<Command> {
  if (candidate.status !== 'success') {
    fail(`${path}.status`, 'expected success');
  }
  if (candidate.protocolVersion !== NATIVE_RUNTIME_PROTOCOL_VERSION) {
    fail(
      `${path}.protocolVersion`,
      `expected ${NATIVE_RUNTIME_PROTOCOL_VERSION}`,
    );
  }
  if (candidate.command !== command) {
    fail(`${path}.command`, `expected ${command}`);
  }
  return {
    status: 'success',
    protocolVersion: NATIVE_RUNTIME_PROTOCOL_VERSION,
    command,
  };
}

export function parseNativeRuntimeIdentity(
  value: unknown,
): NativeRuntimeIdentity {
  const path = 'runtime_identity';
  const candidate = record(value, path);
  exactKeys(candidate, path, [
    'status',
    'protocolVersion',
    'command',
    'bootId',
  ]);
  return {
    ...successBase(candidate, path, 'runtime_identity'),
    bootId: nonBlankString(candidate.bootId, `${path}.bootId`),
  };
}

export function parseNativeRuntimeAck<Command extends NativeRuntimeAckCommand>(
  value: unknown,
  command: Command,
): NativeRuntimeAck & Readonly<{ command: Command }> {
  const candidate = record(value, command);
  exactKeys(candidate, command, ['status', 'protocolVersion', 'command']);
  return successBase(candidate, command, command);
}

export function parseNativeSessionStorageValue(
  value: unknown,
): NativeSessionStorageValue {
  const path = 'get_session_storage_item';
  const candidate = record(value, path);
  exactKeys(candidate, path, [
    'status',
    'protocolVersion',
    'command',
    'key',
    'value',
  ]);
  const base = successBase(candidate, path, 'get_session_storage_item');
  if (candidate.value !== null && typeof candidate.value !== 'string') {
    fail(`${path}.value`, 'expected a string or null');
  }
  return {
    ...base,
    key: nonBlankString(candidate.key, `${path}.key`),
    value: candidate.value,
  };
}

export function parseNativeSessionStorageFaults(
  value: unknown,
): NativeSessionStorageFaults {
  const candidate = record(value, 'session_storage_faults');
  const command = candidate.command;
  if (
    command !== 'enable_session_storage_faults' &&
    command !== 'restore_session_storage_faults'
  ) {
    fail(
      'session_storage_faults.command',
      'expected enable_session_storage_faults or restore_session_storage_faults',
    );
  }
  exactKeys(candidate, command, [
    'status',
    'protocolVersion',
    'command',
    'read',
    'write',
  ]);
  return {
    ...successBase(candidate, command, command),
    read: boolean(candidate.read, `${command}.read`),
    write: boolean(candidate.write, `${command}.write`),
  };
}

export function parseNativeSessionStorageKeyRequest(
  value: unknown,
): NativeSessionStorageKeyRequest {
  const path = 'session_storage_key_request';
  const candidate = record(value, path);
  exactKeys(candidate, path, ['key']);
  return { key: nonBlankString(candidate.key, `${path}.key`) };
}

export function parseNativeSessionStorageItemRequest(
  value: unknown,
): NativeSessionStorageItemRequest {
  const path = 'session_storage_item_request';
  const candidate = record(value, path);
  exactKeys(candidate, path, ['key', 'value']);
  return {
    key: nonBlankString(candidate.key, `${path}.key`),
    value: rawString(candidate.value, `${path}.value`),
  };
}

export function parseNativeSessionStorageFaultRequest(
  value: unknown,
): NativeSessionStorageFaultRequest {
  const path = 'session_storage_fault_request';
  const candidate = record(value, path);
  exactKeys(candidate, path, ['read', 'write']);
  return {
    read: boolean(candidate.read, `${path}.read`),
    write: boolean(candidate.write, `${path}.write`),
  };
}

export function parseNativeAccessibleControlActivationRequest(
  value: unknown,
): NativeAccessibleControlActivationRequest {
  const path = 'accessible_control_activation_request';
  const candidate = record(value, path);
  exactKeys(candidate, path, ['controlName', 'textInput']);
  const controlName = nonBlankString(
    candidate.controlName,
    `${path}.controlName`,
  );
  if (candidate.textInput === null) {
    return { controlName, textInput: null };
  }
  const textInput = record(candidate.textInput, `${path}.textInput`);
  exactKeys(textInput, `${path}.textInput`, ['name', 'value']);
  return {
    controlName,
    textInput: {
      name: nonBlankString(textInput.name, `${path}.textInput.name`),
      value: rawString(textInput.value, `${path}.textInput.value`),
    },
  };
}

export function parseNativeAccessibleControlNameRequest(
  value: unknown,
): NativeAccessibleControlNameRequest {
  const path = 'accessible_control_name_request';
  const candidate = record(value, path);
  exactKeys(candidate, path, ['controlName']);
  return {
    controlName: nonBlankString(candidate.controlName, `${path}.controlName`),
  };
}

export function parseNativeAccessibleControlScrollRequest(
  value: unknown,
): NativeAccessibleControlScrollRequest {
  const path = 'accessible_control_scroll_request';
  const candidate = record(value, path);
  exactKeys(candidate, path, ['controlName', 'x', 'y']);
  return {
    controlName: nonBlankString(candidate.controlName, `${path}.controlName`),
    x: finiteNumber(candidate.x, `${path}.x`),
    y: finiteNumber(candidate.y, `${path}.y`),
  };
}

export function parseNativeAccessibleControlValue(
  value: unknown,
): NativeAccessibleControlValue {
  const path = 'read_accessible_control_value';
  const candidate = record(value, path);
  exactKeys(candidate, path, [
    'status',
    'protocolVersion',
    'command',
    'controlName',
    'value',
  ]);
  return {
    ...successBase(candidate, path, 'read_accessible_control_value'),
    controlName: nonBlankString(candidate.controlName, `${path}.controlName`),
    value: rawString(candidate.value, `${path}.value`),
  };
}
