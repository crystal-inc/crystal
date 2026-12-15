import { validateOps, type Operation } from '@crystal/universal-plugin';
import {
  decodeCrystalRpcOperations,
  encodeCrystalCommitWarnings,
} from '@crystal/universal-plugin/crystal';
import type { SessionBackend } from '@crystal/universal-plugin/session';
import { devTrace } from '@repo/shared';
import {
  parseOpaqueDocumentHandle,
  type InstalledPluginArtifact,
  type JsonValue,
  type RpcError,
} from '@crystal/plugin-runtime';
import {
  prepareInstalledPluginUi,
  type PreparedPluginUi,
} from '../ui/installedPluginUi';

const MAX_OPERATION_COUNT = 4096;
const MAX_LABEL_BYTES = 256;
const MAX_UI_DIMENSION = 2_048;
const MAX_UI_TITLE_BYTES = 256;
const encoder = new TextEncoder();

export class PluginRpcDispatchError extends Error {
  readonly kind: RpcError['kind'];

  constructor(kind: RpcError['kind'], message: string) {
    super(message);
    this.name = 'PluginRpcDispatchError';
    this.kind = kind;
  }
}

export type PluginRpcDispatcher = (
  method: string,
  params: JsonValue,
) => Promise<JsonValue>;
export type PluginRpcMethodHandler = (params: JsonValue) => Promise<JsonValue>;
export type PluginRpcMethodHandlers = Readonly<
  Record<string, PluginRpcMethodHandler>
>;

type PluginRpcBackend = Pick<SessionBackend, 'commit'> &
  Partial<Pick<SessionBackend, 'selection' | 'hydrate' | 'ui' | 'storage'>>;

export interface PluginRpcDispatcherOptions {
  readonly backend: PluginRpcBackend;
  readonly artifact: InstalledPluginArtifact;
  readonly signal?: AbortSignal;
  readonly extensions?: PluginRpcMethodHandlers;
  readonly prepareUi?: (
    artifact: InstalledPluginArtifact,
  ) => Promise<PreparedPluginUi>;
}

function isJsonObject(
  value: JsonValue,
): value is { readonly [key: string]: JsonValue } {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(
  value: { readonly [key: string]: JsonValue },
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length && actual.every((key) => keys.includes(key))
  );
}

function storageKey(params: JsonValue): string {
  if (
    !isJsonObject(params) ||
    !hasExactKeys(params, ['key']) ||
    typeof params.key !== 'string'
  ) {
    throw new PluginRpcDispatchError(
      'InvalidRequest',
      'storage params must contain exactly a string key',
    );
  }
  return params.key;
}

function uiOptions(params: JsonValue): {
  readonly kind: 'html';
  readonly width?: number;
  readonly height?: number;
  readonly visible?: boolean;
  readonly title?: string;
} {
  if (!isJsonObject(params))
    throw new PluginRpcDispatchError(
      'InvalidRequest',
      'UI options must be an object',
    );
  const allowed = ['width', 'height', 'visible', 'title'];
  if (Object.keys(params).some((key) => !allowed.includes(key))) {
    throw new PluginRpcDispatchError(
      'InvalidRequest',
      'UI options contain an unsupported field',
    );
  }
  for (const dimension of ['width', 'height'] as const) {
    const value = params[dimension];
    if (
      value !== undefined &&
      (!Number.isInteger(value) ||
        (value as number) < 1 ||
        (value as number) > MAX_UI_DIMENSION)
    ) {
      throw new PluginRpcDispatchError(
        'InvalidRequest',
        `UI ${dimension} is outside the supported range`,
      );
    }
  }
  if (params.visible !== undefined && typeof params.visible !== 'boolean') {
    throw new PluginRpcDispatchError(
      'InvalidRequest',
      'UI visibility must be boolean',
    );
  }
  if (
    params.title !== undefined &&
    (typeof params.title !== 'string' ||
      params.title.includes('\0') ||
      encoder.encode(params.title).byteLength > MAX_UI_TITLE_BYTES)
  ) {
    throw new PluginRpcDispatchError('InvalidRequest', 'UI title is invalid');
  }
  return {
    kind: 'html',
    ...(params.width === undefined ? {} : { width: params.width as number }),
    ...(params.height === undefined ? {} : { height: params.height as number }),
    ...(params.visible === undefined
      ? {}
      : { visible: params.visible as boolean }),
    ...(params.title === undefined ? {} : { title: params.title as string }),
  };
}

function operationBatch(params: JsonValue): {
  readonly label: string;
  readonly operations: Operation[];
} {
  if (!isJsonObject(params)) {
    throw new PluginRpcDispatchError(
      'InvalidRequest',
      'params must be an object',
    );
  }
  const keys = Object.keys(params);
  if (
    keys.length !== 2 ||
    !keys.includes('label') ||
    !keys.includes('operations')
  ) {
    throw new PluginRpcDispatchError(
      'InvalidRequest',
      'params must contain exactly label and operations',
    );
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
    rawOperations.some(
      (operation) =>
        operation === null ||
        typeof operation !== 'object' ||
        Array.isArray(operation),
    )
  ) {
    throw new PluginRpcDispatchError(
      'InvalidRequest',
      'invalid operation batch',
    );
  }
  const operations = rawOperations as unknown as Operation[];
  try {
    validateOps(operations);
  } catch {
    throw new PluginRpcDispatchError(
      'InvalidRequest',
      'invalid neutral operation stream',
    );
  }
  return { label, operations };
}

export function createPluginRpcDispatcher(
  options: PluginRpcDispatcherOptions,
): PluginRpcDispatcher {
  const {
    backend,
    artifact,
    signal,
    extensions = {},
    prepareUi = prepareInstalledPluginUi,
  } = options;
  let activeUi: PreparedPluginUi | undefined;
  let uiGeneration = 0;
  const releaseUi = (closeHost: boolean): void => {
    activeUi?.revoke();
    activeUi = undefined;
    if (closeHost) backend.ui?.close();
  };
  signal?.addEventListener(
    'abort',
    () => {
      uiGeneration += 1;
      releaseUi(true);
    },
    { once: true },
  );
  const commitOperations = async (params: JsonValue): Promise<JsonValue> => {
    const batch = operationBatch(params);
    const warnings = await backend.commit(
      batch.label,
      decodeCrystalRpcOperations(batch.operations),
    );
    if (warnings.length > 0) {
      // Older SDKs only read the original warning fields in the RPC response.
      devTrace('workspace.plugin-commit-warnings', () => ({
        pluginId: artifact.pluginId,
        count: warnings.length,
        fields: [...new Set(warnings.map(({ field }) => field))],
      }));
    }
    return encodeCrystalCommitWarnings(warnings);
  };

  const handlers = new Map<string, PluginRpcMethodHandler>([
    ['workspace.applyOperations', commitOperations],
    [
      'document.selection',
      async (params) => {
        if (params !== null)
          throw new PluginRpcDispatchError(
            'InvalidRequest',
            'selection params must be null',
          );
        if (!backend.selection)
          throw new PluginRpcDispatchError(
            'HostFailure',
            'document selection is unavailable',
          );
        return { nodeIds: await backend.selection() };
      },
    ],
    [
      'document.hydrate',
      async (params) => {
        if (
          !isJsonObject(params) ||
          Object.keys(params).length !== 1 ||
          !Array.isArray(params.nodeIds)
        ) {
          throw new PluginRpcDispatchError(
            'InvalidRequest',
            'hydrate params must contain exactly nodeIds',
          );
        }
        if (
          params.nodeIds.length > MAX_OPERATION_COUNT ||
          params.nodeIds.some((id) => !parseOpaqueDocumentHandle(id).ok)
        ) {
          throw new PluginRpcDispatchError(
            'InvalidRequest',
            'hydrate node ids are invalid',
          );
        }
        if (!backend.hydrate)
          throw new PluginRpcDispatchError(
            'HostFailure',
            'document hydration is unavailable',
          );
        const hydrated = await backend.hydrate(params.nodeIds as never);
        return { nodes: [...hydrated.values()] } as unknown as JsonValue;
      },
    ],
    [
      'ui.open',
      async (params) => {
        const presentation = uiOptions(params);
        if (!backend.ui)
          throw new PluginRpcDispatchError(
            'HostFailure',
            'plugin UI is unavailable',
          );
        signal?.throwIfAborted();
        const generation = ++uiGeneration;
        const prepared = await prepareUi(artifact);
        if (generation !== uiGeneration || signal?.aborted) {
          prepared.revoke();
          throw new PluginRpcDispatchError(
            'HostFailure',
            'plugin UI session is closed',
          );
        }
        releaseUi(false);
        activeUi = prepared;
        try {
          backend.ui.show(prepared.html, presentation);
        } catch (error) {
          activeUi = undefined;
          prepared.revoke();
          throw error;
        }
        return null;
      },
    ],
    [
      'ui.close',
      async (params) => {
        if (params !== null)
          throw new PluginRpcDispatchError(
            'InvalidRequest',
            'UI close params must be null',
          );
        uiGeneration += 1;
        releaseUi(true);
        return null;
      },
    ],
    [
      'ui.message',
      async (params) => {
        if (!isJsonObject(params) || !hasExactKeys(params, ['value'])) {
          throw new PluginRpcDispatchError(
            'InvalidRequest',
            'UI message params must contain exactly value',
          );
        }
        if (!backend.ui)
          throw new PluginRpcDispatchError(
            'HostFailure',
            'plugin UI is unavailable',
          );
        backend.ui.postMessage(params.value);
        return null;
      },
    ],
    [
      'clientStorage.read',
      async (params) => {
        if (!backend.storage)
          throw new PluginRpcDispatchError(
            'HostFailure',
            'plugin storage is unavailable',
          );
        const value = await backend.storage.getAsync(storageKey(params));
        return value === undefined
          ? ({ found: false } as JsonValue)
          : ({ found: true, value: value as JsonValue } as JsonValue);
      },
    ],
    [
      'clientStorage.write',
      async (params) => {
        if (
          !isJsonObject(params) ||
          !hasExactKeys(params, ['key', 'value']) ||
          typeof params.key !== 'string'
        ) {
          throw new PluginRpcDispatchError(
            'InvalidRequest',
            'storage write params must contain exactly key and value',
          );
        }
        if (!backend.storage)
          throw new PluginRpcDispatchError(
            'HostFailure',
            'plugin storage is unavailable',
          );
        await backend.storage.setAsync(params.key, params.value);
        return null;
      },
    ],
    [
      'clientStorage.list',
      async (params) => {
        if (params !== null)
          throw new PluginRpcDispatchError(
            'InvalidRequest',
            'storage list params must be null',
          );
        if (!backend.storage)
          throw new PluginRpcDispatchError(
            'HostFailure',
            'plugin storage is unavailable',
          );
        return { keys: await backend.storage.keysAsync() };
      },
    ],
    [
      'clientStorage.delete',
      async (params) => {
        if (!backend.storage)
          throw new PluginRpcDispatchError(
            'HostFailure',
            'plugin storage is unavailable',
          );
        await backend.storage.deleteAsync(storageKey(params));
        return null;
      },
    ],
  ]);
  for (const [method, handler] of Object.entries(extensions)) {
    if (handlers.has(method))
      throw new Error(`duplicate plugin RPC method handler: ${method}`);
    handlers.set(method, handler);
  }

  return async (method, params) => {
    const handler = handlers.get(method);
    if (!handler)
      throw new PluginRpcDispatchError(
        'UnknownMethod',
        `unsupported RPC method: ${method}`,
      );
    return handler(params);
  };
}
