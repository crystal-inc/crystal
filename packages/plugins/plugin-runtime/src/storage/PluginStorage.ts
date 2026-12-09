import { PLUGIN_ID_PATTERN } from '../pluginData/contract';

export interface PluginStoragePolicy {
  readonly maxKeyBytes: number;
  readonly maxValueBytes: number;
  readonly maxEntries: number;
  readonly maxTotalBytes: number;
}

export const DEFAULT_PLUGIN_STORAGE_POLICY: Readonly<PluginStoragePolicy> =
  Object.freeze({
    maxKeyBytes: 256,
    maxValueBytes: 1024 * 1024,
    maxEntries: 1_024,
    maxTotalBytes: 5 * 1024 * 1024,
  });

export interface PluginStorageMutation {
  readonly key: string;
  readonly value: Uint8Array | undefined;
  readonly maxEntries: number;
  readonly maxTotalBytes: number;
}

export interface PluginStorageBackend {
  read(namespace: string, key: string): Promise<Uint8Array | undefined>;
  keys(namespace: string): Promise<readonly string[]>;
  mutate(
    namespace: string,
    mutation: PluginStorageMutation,
  ): Promise<'committed' | 'quota-exceeded'>;
  clear(namespace: string): Promise<void>;
}

export type PluginStorageError =
  | { readonly kind: 'InvalidKey' }
  | { readonly kind: 'ValueTooLarge'; readonly maxBytes: number }
  | { readonly kind: 'QuotaExceeded' }
  | { readonly kind: 'StorageFailure' };

export type PluginStorageResult<T = void> =
  | ([T] extends [void]
      ? { readonly ok: true }
      : { readonly ok: true; readonly value: T })
  | { readonly ok: false; readonly error: PluginStorageError };

export interface PluginStorageSession {
  get(key: string): Promise<PluginStorageResult<Uint8Array | undefined>>;
  set(key: string, value: Uint8Array): Promise<PluginStorageResult>;
  delete(key: string): Promise<PluginStorageResult>;
  keys(): Promise<PluginStorageResult<readonly string[]>>;
  clear(): Promise<PluginStorageResult>;
}

export class PluginStorage {
  readonly #backend: PluginStorageBackend;
  readonly #policy: Readonly<PluginStoragePolicy>;

  constructor(
    backend: PluginStorageBackend,
    policy: Readonly<PluginStoragePolicy> = DEFAULT_PLUGIN_STORAGE_POLICY,
  ) {
    this.#backend = backend;
    this.#policy = Object.freeze({ ...policy });
  }

  /** Host-only factory: guest messages never carry or override this identity. */
  forPlugin(pluginId: string): PluginStorageSession {
    if (!PLUGIN_ID_PATTERN.test(pluginId))
      throw new Error('invalid installed plugin identity');
    const namespace = `plugin-storage:v1:${pluginId}`;
    const backend = this.#backend;
    const policy = this.#policy;
    const keyError = (key: string): PluginStorageError | undefined => {
      const bytes = new TextEncoder().encode(key).byteLength;
      return key.length === 0 ||
        key.includes('\0') ||
        bytes > policy.maxKeyBytes
        ? { kind: 'InvalidKey' }
        : undefined;
    };
    const storageFailure = (): {
      readonly ok: false;
      readonly error: PluginStorageError;
    } => ({
      ok: false,
      error: { kind: 'StorageFailure' },
    });

    const session: PluginStorageSession = {
      async get(key) {
        const invalid = keyError(key);
        if (invalid) return { ok: false, error: invalid };
        try {
          return {
            ok: true,
            value: (await backend.read(namespace, key))?.slice(),
          };
        } catch {
          return storageFailure();
        }
      },
      async set(key, value) {
        const invalid = keyError(key);
        if (invalid) return { ok: false, error: invalid };
        if (value.byteLength > policy.maxValueBytes) {
          return {
            ok: false,
            error: { kind: 'ValueTooLarge', maxBytes: policy.maxValueBytes },
          };
        }
        try {
          const outcome = await backend.mutate(namespace, {
            key,
            value: value.slice(),
            maxEntries: policy.maxEntries,
            maxTotalBytes: policy.maxTotalBytes,
          });
          return outcome === 'committed'
            ? { ok: true }
            : { ok: false, error: { kind: 'QuotaExceeded' } };
        } catch {
          return storageFailure();
        }
      },
      async delete(key) {
        const invalid = keyError(key);
        if (invalid) return { ok: false, error: invalid };
        try {
          await backend.mutate(namespace, {
            key,
            value: undefined,
            maxEntries: policy.maxEntries,
            maxTotalBytes: policy.maxTotalBytes,
          });
          return { ok: true };
        } catch {
          return storageFailure();
        }
      },
      async keys() {
        try {
          return {
            ok: true,
            value: Object.freeze([...(await backend.keys(namespace))].sort()),
          };
        } catch {
          return storageFailure();
        }
      },
      async clear() {
        try {
          await backend.clear(namespace);
          return { ok: true };
        } catch {
          return storageFailure();
        }
      },
    };
    return Object.freeze(session);
  }
}
