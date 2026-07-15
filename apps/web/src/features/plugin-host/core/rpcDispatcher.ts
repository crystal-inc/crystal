import { validateOps, type Operation } from '@glaze/universal-plugin';
import type { SessionBackend } from '@glaze/universal-plugin/session';
import { parseOpaqueDocumentHandle, type JsonValue, type RpcError } from '@glaze/plugin-runtime';

const MAX_OPERATION_COUNT = 4096;
const MAX_LABEL_BYTES = 256;
const encoder = new TextEncoder();

export class PluginRpcDispatchError extends Error {
  readonly kind: RpcError['kind'];

  constructor(kind: RpcError['kind'], message: string) {
    super(message);
    this.name = 'PluginRpcDispatchError';
    this.kind = kind;
  }
}

export type PluginRpcDispatcher = (method: string, params: JsonValue) => Promise<JsonValue>;
export type PluginRpcMethodHandler = (params: JsonValue) => Promise<JsonValue>;
export type PluginRpcMethodHandlers = Readonly<Record<string, PluginRpcMethodHandler>>;

type PluginRpcBackend = Pick<SessionBackend, 'commit'> & Partial<Pick<SessionBackend, 'selection' | 'hydrate'>>;

function isJsonObject(value: JsonValue): value is { readonly [key: string]: JsonValue } {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function operationBatch(params: JsonValue): {
  readonly label: string;
  readonly operations: Operation[];
} {
  if (!isJsonObject(params)) {
    throw new PluginRpcDispatchError('InvalidRequest', 'params must be an object');
  }
  const keys = Object.keys(params);
  if (keys.length !== 2 || !keys.includes('label') || !keys.includes('operations')) {
    throw new PluginRpcDispatchError('InvalidRequest', 'params must contain exactly label and operations');
  }
  const label = params.label;
  const rawOperations = params.operations;
  if (
    typeof label !== 'string' ||
    label.length === 0 ||
    label.includes('\0') ||
    encoder.encode(label).byteLength > MAX_LABEL_BYTES ||
    !Array.isArray(rawOperations) ||
    rawOperations.length === 0 ||
    rawOperations.length > MAX_OPERATION_COUNT ||
    rawOperations.some((operation) => operation === null || typeof operation !== 'object' || Array.isArray(operation))
  ) {
    throw new PluginRpcDispatchError('InvalidRequest', 'invalid operation batch');
  }
  const operations = rawOperations as unknown as Operation[];
  try {
    validateOps(operations);
  } catch {
    throw new PluginRpcDispatchError('InvalidRequest', 'invalid neutral operation stream');
  }
  return { label, operations };
}

export function createPluginRpcDispatcher(
  backend: PluginRpcBackend,
  extensions: PluginRpcMethodHandlers = {},
): PluginRpcDispatcher {
  const commitOperations = async (params: JsonValue): Promise<JsonValue> => {
    const batch = operationBatch(params);
    const warnings = await backend.commit(batch.label, batch.operations);
    return {
      warnings: warnings.map(({ host, ref, field, reason, from, to }) => ({
        host,
        ref,
        field,
        reason,
        from: from as JsonValue,
        to: to as JsonValue,
      })),
    };
  };

  const handlers = new Map<string, PluginRpcMethodHandler>([
    ['workspace.applyOperations', commitOperations],
    [
      'document.selection',
      async (params) => {
        if (params !== null) throw new PluginRpcDispatchError('InvalidRequest', 'selection params must be null');
        if (!backend.selection) throw new PluginRpcDispatchError('HostFailure', 'document selection is unavailable');
        return { nodeIds: await backend.selection() };
      },
    ],
    [
      'document.hydrate',
      async (params) => {
        if (!isJsonObject(params) || Object.keys(params).length !== 1 || !Array.isArray(params.nodeIds)) {
          throw new PluginRpcDispatchError('InvalidRequest', 'hydrate params must contain exactly nodeIds');
        }
        if (
          params.nodeIds.length > MAX_OPERATION_COUNT ||
          params.nodeIds.some((id) => !parseOpaqueDocumentHandle(id).ok)
        ) {
          throw new PluginRpcDispatchError('InvalidRequest', 'hydrate node ids are invalid');
        }
        if (!backend.hydrate) throw new PluginRpcDispatchError('HostFailure', 'document hydration is unavailable');
        const hydrated = await backend.hydrate(params.nodeIds as never);
        return { nodes: [...hydrated.values()] } as unknown as JsonValue;
      },
    ],
  ]);
  for (const [method, handler] of Object.entries(extensions)) {
    if (handlers.has(method)) throw new Error(`duplicate plugin RPC method handler: ${method}`);
    handlers.set(method, handler);
  }

  return async (method, params) => {
    const handler = handlers.get(method);
    if (!handler) throw new PluginRpcDispatchError('UnknownMethod', `unsupported RPC method: ${method}`);
    return handler(params);
  };
}
