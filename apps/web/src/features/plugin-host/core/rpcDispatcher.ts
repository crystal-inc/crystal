import { validateOps, type Operation } from '@glaze/universal-plugin';
import type { SessionBackend } from '@glaze/universal-plugin/session';
import type { JsonValue, RpcError } from '@glaze/plugin-runtime';

const MAX_OPERATION_COUNT = 4096;
const MAX_LABEL_BYTES = 256;
const encoder = new TextEncoder();
const VARIABLE_OPERATION_KINDS = new Set<Operation['kind']>(['create-variable-set', 'create-variable']);
const PLUGIN_DATA_OPERATION_KINDS = new Set<Operation['kind']>([
  'set-private-plugin-data',
  'set-shared-plugin-data',
]);

export class PluginRpcDispatchError extends Error {
  readonly kind: RpcError['kind'];

  constructor(kind: RpcError['kind'], message: string) {
    super(message);
    this.name = 'PluginRpcDispatchError';
    this.kind = kind;
  }
}

export type PluginRpcDispatcher = (method: string, params: JsonValue) => Promise<JsonValue>;

function isJsonObject(value: JsonValue): value is { readonly [key: string]: JsonValue } {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function operationBatch(params: JsonValue): { readonly label: string; readonly operations: Operation[] } {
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
  backend: Pick<SessionBackend, 'commit'>,
): PluginRpcDispatcher {
  return async (method, params) => {
    const batch = operationBatch(params);
    if (method === 'document.applyOperations') {
      if (batch.operations.some((operation) =>
        VARIABLE_OPERATION_KINDS.has(operation.kind) || PLUGIN_DATA_OPERATION_KINDS.has(operation.kind))) {
        throw new PluginRpcDispatchError('InvalidRequest', 'operation belongs to another permission family');
      }
    } else if (method === 'variables.applyOperations') {
      if (batch.operations.some((operation) => !VARIABLE_OPERATION_KINDS.has(operation.kind))) {
        throw new PluginRpcDispatchError('InvalidRequest', 'operation belongs to another permission family');
      }
    } else {
      throw new PluginRpcDispatchError('UnknownMethod', `unsupported RPC method: ${method}`);
    }

    const warnings = await backend.commit(batch.label, batch.operations);
    return {
      warnings: warnings.map(({ host, ref, field, reason }) => ({ host, ref, field, reason })),
    };
  };
}
