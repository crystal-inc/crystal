export const RPC_PROTOCOL = 'crystal.plugin-rpc' as const;
export const RPC_PROTOCOL_VERSION = 1 as const;
export const MAX_RPC_MESSAGE_BYTES = 256 * 1024;
export const MAX_RPC_ID_BYTES = 128;
export const MAX_OPAQUE_HANDLE_BYTES = 256;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

declare const opaqueDocumentHandleBrand: unique symbol;
export type OpaqueDocumentHandle = string & {
  readonly [opaqueDocumentHandleBrand]: true;
};

export type CancellationReason =
  | 'plugin-request'
  | 'host-request'
  | 'timeout'
  | 'session-closed';

export type RpcError = {
  readonly kind:
    | 'InvalidRequest'
    | 'PermissionDenied'
    | 'UnknownMethod'
    | 'HostFailure'
    | 'RuntimeFailure';
  readonly message?: string;
};

export type RpcTerminal<T extends JsonValue = JsonValue> =
  | { readonly status: 'success'; readonly value: T }
  | { readonly status: 'error'; readonly error: RpcError }
  | { readonly status: 'cancelled'; readonly reason: CancellationReason };

interface RpcEnvelopeBase {
  readonly protocol: typeof RPC_PROTOCOL;
  readonly version: typeof RPC_PROTOCOL_VERSION;
  readonly sessionId: string;
  readonly requestId: string;
}

export interface RpcRequestEnvelope extends RpcEnvelopeBase {
  readonly kind: 'request';
  readonly method: string;
  readonly params: JsonValue;
}

export interface RpcCancelEnvelope extends RpcEnvelopeBase {
  readonly kind: 'cancel';
  readonly reason: CancellationReason;
}

export interface RpcTerminalEnvelope<
  T extends JsonValue = JsonValue,
> extends RpcEnvelopeBase {
  readonly kind: 'terminal';
  readonly terminal: RpcTerminal<T>;
}

export type RpcEnvelope =
  | RpcRequestEnvelope
  | RpcCancelEnvelope
  | RpcTerminalEnvelope;

const encoder = new TextEncoder();

export function isOpaqueRpcId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !value.includes('\0') &&
    encoder.encode(value).byteLength <= MAX_RPC_ID_BYTES
  );
}

export type OpaqueDocumentHandleResult =
  | { readonly ok: true; readonly handle: OpaqueDocumentHandle }
  | {
      readonly ok: false;
      readonly error: { readonly kind: 'InvalidDocumentHandle' };
    };

export function parseOpaqueDocumentHandle(
  value: unknown,
): OpaqueDocumentHandleResult {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.includes('\0') ||
    encoder.encode(value).byteLength > MAX_OPAQUE_HANDLE_BYTES
  ) {
    return { ok: false, error: { kind: 'InvalidDocumentHandle' } };
  }
  return { ok: true, handle: value as OpaqueDocumentHandle };
}
