import {
  PluginStorage,
  type PluginStorageBackend,
  type PluginStorageMutation,
  type PluginStorageSession,
} from '@crystal/plugin-runtime';
import type { KVPort } from '@crystal/universal-plugin/session';

/**
 * The product client-storage port: a per-plugin IndexedDB key/value
 * store keyed by `pluginId`, driving the SDK's neutral `createClientStorage`
 * capability (`figma.clientStorage.getAsync` / `setAsync` / `keysAsync` /
 * `deleteAsync`). Penpot has no clientStorage — its façade never constructs the
 * capability (a loud `Unimplemented('penpot.clientStorage')`).
 *
 * Identity, namespaces and quotas belong to `PluginStorage`; this file is only
 * its browser persistence adapter plus the SDK's JSON-value projection. Keeping
 * those responsibilities separate gives native/web one policy and prevents an
 * iframe or guest message from choosing its own namespace.
 */

const STORE = 'kv';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** Canonical IndexedDB database name for a plugin's private KV store. */
export function pluginStorageDbName(namespace: string): string {
  return namespace;
}

function openDb(namespace: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(pluginStorageDbName(namespace), 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function runRequest<T>(
  namespace: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb(namespace).then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = fn(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(request.result);
        };
        tx.onabort = tx.onerror = () => {
          db.close();
          reject(tx.error ?? request.error);
        };
      }),
  );
}

class IndexedDbPluginStorageBackend implements PluginStorageBackend {
  read(namespace: string, key: string): Promise<Uint8Array | undefined> {
    return runRequest<Uint8Array | undefined>(namespace, 'readonly', (store) =>
      store.get(key),
    );
  }

  keys(namespace: string): Promise<readonly string[]> {
    return runRequest<IDBValidKey[]>(namespace, 'readonly', (store) =>
      store.getAllKeys(),
    ).then((keys) => keys.map(String));
  }

  async mutate(
    namespace: string,
    mutation: PluginStorageMutation,
  ): Promise<'committed' | 'quota-exceeded'> {
    const db = await openDb(namespace);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const keysRequest = store.getAllKeys();
      const valuesRequest = store.getAll();
      let outcome: 'committed' | 'quota-exceeded' = 'committed';

      valuesRequest.onsuccess = () => {
        const entries = new Map<string, Uint8Array>();
        const keys = keysRequest.result;
        for (let index = 0; index < keys.length; index += 1) {
          entries.set(
            String(keys[index]),
            valuesRequest.result[index] as Uint8Array,
          );
        }
        if (mutation.value === undefined) entries.delete(mutation.key);
        else entries.set(mutation.key, mutation.value);
        const totalBytes = [...entries].reduce(
          (total, [key, value]) =>
            total + encoder.encode(key).byteLength + value.byteLength,
          0,
        );
        if (
          entries.size > mutation.maxEntries ||
          totalBytes > mutation.maxTotalBytes
        ) {
          outcome = 'quota-exceeded';
          tx.abort();
          return;
        }
        if (mutation.value === undefined) store.delete(mutation.key);
        else store.put(mutation.value, mutation.key);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(outcome);
      };
      tx.onabort = () => {
        db.close();
        if (outcome === 'quota-exceeded') resolve(outcome);
        else reject(tx.error);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async clear(namespace: string): Promise<void> {
    await runRequest(namespace, 'readwrite', (store) => store.clear());
  }
}

const storage = new PluginStorage(new IndexedDbPluginStorageBackend());

function requireSuccess<T>(
  result:
    | Awaited<ReturnType<PluginStorageSession['get']>>
    | { readonly ok: true; readonly value?: T }
    | { readonly ok: false; readonly error: { readonly kind: string } },
): T | undefined {
  if (!result.ok)
    throw new Error(`Plugin storage failed: ${result.error.kind}`);
  return result.value as T | undefined;
}

function encodeValue(value: unknown): Uint8Array {
  const json = JSON.stringify(value);
  if (json === undefined)
    throw new TypeError('Plugin storage accepts JSON values only');
  return encoder.encode(json);
}

/** Build the per-plugin {@link KVPort}. Identity is bound once, host-side. */
export function createClientStoragePort(pluginId: string): KVPort {
  const session = storage.forPlugin(pluginId);
  return {
    get: async (key) => {
      const value = requireSuccess<Uint8Array>(await session.get(key));
      return value === undefined
        ? undefined
        : JSON.parse(decoder.decode(value));
    },
    set: async (key, value) => {
      requireSuccess(await session.set(key, encodeValue(value)));
    },
    keys: async () =>
      requireSuccess<readonly string[]>(await session.keys())?.slice() ?? [],
    delete: async (key) => {
      requireSuccess(await session.delete(key));
    },
  };
}

/** Host lifecycle hook used when an installed plugin is removed/reset. */
export async function clearClientStorage(pluginId: string): Promise<void> {
  requireSuccess(await storage.forPlugin(pluginId).clear());
}
