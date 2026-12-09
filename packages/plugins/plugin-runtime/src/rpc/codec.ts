import { permissionsForRpcMethod } from '../permissions/permissionRegistry';
import {
  MAX_RPC_MESSAGE_BYTES,
  RPC_PROTOCOL,
  RPC_PROTOCOL_VERSION,
  isOpaqueRpcId,
  type CancellationReason,
  type JsonValue,
  type RpcEnvelope,
  type RpcError,
  type RpcTerminal,
} from './envelope';

export type RpcCodecError =
  | {
      readonly kind: 'MessageTooLarge';
      readonly bytes: number;
      readonly maxBytes: number;
    }
  | { readonly kind: 'MalformedUtf8' }
  | { readonly kind: 'MalformedJson' }
  | { readonly kind: 'ProtocolMismatch'; readonly found: unknown }
  | { readonly kind: 'VersionMismatch'; readonly found: unknown }
  | { readonly kind: 'UnknownRpcMethod'; readonly method: string }
  | { readonly kind: 'InvalidEnvelope'; readonly detail: string };

export type RpcDecodeResult =
  | { readonly ok: true; readonly envelope: RpcEnvelope }
  | { readonly ok: false; readonly error: RpcCodecError };

export type RpcEncodeResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly error: RpcCodecError };

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const cancellationReasons = new Set<CancellationReason>([
  'plugin-request',
  'host-request',
  'timeout',
  'session-closed',
]);
const errorKinds = new Set<RpcError['kind']>([
  'InvalidRequest',
  'PermissionDenied',
  'UnknownMethod',
  'HostFailure',
  'RuntimeFailure',
]);

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return undefined;
  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length && actual.every((key) => keys.includes(key))
  );
}

function isJsonValue(value: unknown): value is JsonValue {
  const pending: Array<{ value: unknown; depth: number }> = [
    { value, depth: 0 },
  ];
  let visited = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (++visited > 10_000 || current.depth > 32) return false;
    if (
      current.value === null ||
      typeof current.value === 'string' ||
      typeof current.value === 'boolean'
    )
      continue;
    if (typeof current.value === 'number') {
      if (!Number.isFinite(current.value)) return false;
      continue;
    }
    if (Array.isArray(current.value)) {
      for (const item of current.value)
        pending.push({ value: item, depth: current.depth + 1 });
      continue;
    }
    const object = record(current.value);
    if (!object) return false;
    let descriptors: Record<string, PropertyDescriptor>;
    try {
      descriptors = Object.getOwnPropertyDescriptors(object);
    } catch {
      return false;
    }
    for (const descriptor of Object.values(descriptors)) {
      if (!Object.hasOwn(descriptor, 'value')) return false;
      pending.push({ value: descriptor.value, depth: current.depth + 1 });
    }
  }
  return true;
}

function isCancellationReason(value: unknown): value is CancellationReason {
  return (
    typeof value === 'string' &&
    cancellationReasons.has(value as CancellationReason)
  );
}

function isRpcError(value: unknown): value is RpcError {
  const object = record(value);
  if (
    !object ||
    !hasExactKeys(
      object,
      object.message === undefined ? ['kind'] : ['kind', 'message'],
    )
  )
    return false;
  return (
    typeof object.kind === 'string' &&
    errorKinds.has(object.kind as RpcError['kind']) &&
    (object.message === undefined || typeof object.message === 'string')
  );
}

function isTerminal(value: unknown): value is RpcTerminal {
  const object = record(value);
  if (!object) return false;
  if (object.status === 'success')
    return (
      hasExactKeys(object, ['status', 'value']) && isJsonValue(object.value)
    );
  if (object.status === 'error')
    return (
      hasExactKeys(object, ['status', 'error']) && isRpcError(object.error)
    );
  if (object.status === 'cancelled') {
    return (
      hasExactKeys(object, ['status', 'reason']) &&
      isCancellationReason(object.reason)
    );
  }
  return false;
}

function validateEnvelope(value: unknown): RpcDecodeResult {
  const object = record(value);
  if (!object)
    return {
      ok: false,
      error: { kind: 'InvalidEnvelope', detail: 'envelope must be an object' },
    };
  if (object.protocol !== RPC_PROTOCOL) {
    return {
      ok: false,
      error: { kind: 'ProtocolMismatch', found: object.protocol },
    };
  }
  if (object.version !== RPC_PROTOCOL_VERSION) {
    return {
      ok: false,
      error: { kind: 'VersionMismatch', found: object.version },
    };
  }
  if (!isOpaqueRpcId(object.sessionId) || !isOpaqueRpcId(object.requestId)) {
    return {
      ok: false,
      error: {
        kind: 'InvalidEnvelope',
        detail: 'invalid session or request id',
      },
    };
  }
  if (object.kind === 'request') {
    if (
      !hasExactKeys(object, [
        'protocol',
        'version',
        'kind',
        'sessionId',
        'requestId',
        'method',
        'params',
      ])
    ) {
      return {
        ok: false,
        error: {
          kind: 'InvalidEnvelope',
          detail: 'unknown or missing request field',
        },
      };
    }
    if (typeof object.method !== 'string' || !isJsonValue(object.params)) {
      return {
        ok: false,
        error: {
          kind: 'InvalidEnvelope',
          detail: 'invalid request method or params',
        },
      };
    }
    if (!permissionsForRpcMethod(object.method)) {
      return {
        ok: false,
        error: { kind: 'UnknownRpcMethod', method: object.method },
      };
    }
    return { ok: true, envelope: object as unknown as RpcEnvelope };
  }
  if (object.kind === 'cancel') {
    if (
      !hasExactKeys(object, [
        'protocol',
        'version',
        'kind',
        'sessionId',
        'requestId',
        'reason',
      ]) ||
      !isCancellationReason(object.reason)
    ) {
      return {
        ok: false,
        error: { kind: 'InvalidEnvelope', detail: 'invalid cancellation' },
      };
    }
    return { ok: true, envelope: object as unknown as RpcEnvelope };
  }
  if (object.kind === 'terminal') {
    if (
      !hasExactKeys(object, [
        'protocol',
        'version',
        'kind',
        'sessionId',
        'requestId',
        'terminal',
      ]) ||
      !isTerminal(object.terminal)
    ) {
      return {
        ok: false,
        error: { kind: 'InvalidEnvelope', detail: 'invalid terminal response' },
      };
    }
    return { ok: true, envelope: object as unknown as RpcEnvelope };
  }
  return {
    ok: false,
    error: { kind: 'InvalidEnvelope', detail: 'unknown envelope kind' },
  };
}

export function decodeRpcEnvelope(bytes: Uint8Array): RpcDecodeResult {
  if (bytes.byteLength > MAX_RPC_MESSAGE_BYTES) {
    return {
      ok: false,
      error: {
        kind: 'MessageTooLarge',
        bytes: bytes.byteLength,
        maxBytes: MAX_RPC_MESSAGE_BYTES,
      },
    };
  }
  let source: string;
  try {
    source = decoder.decode(bytes);
  } catch {
    return { ok: false, error: { kind: 'MalformedUtf8' } };
  }
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return { ok: false, error: { kind: 'MalformedJson' } };
  }
  return validateEnvelope(value);
}

export function encodeRpcEnvelope(envelope: RpcEnvelope): RpcEncodeResult {
  let validated: RpcDecodeResult;
  try {
    validated = validateEnvelope(envelope);
  } catch {
    return {
      ok: false,
      error: { kind: 'InvalidEnvelope', detail: 'envelope inspection failed' },
    };
  }
  if (!validated.ok) return validated;
  const bytes = encoder.encode(JSON.stringify(envelope));
  if (bytes.byteLength > MAX_RPC_MESSAGE_BYTES) {
    return {
      ok: false,
      error: {
        kind: 'MessageTooLarge',
        bytes: bytes.byteLength,
        maxBytes: MAX_RPC_MESSAGE_BYTES,
      },
    };
  }
  return { ok: true, bytes };
}
