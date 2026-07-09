import type { KVPort } from '@glaze/universal-plugin/session';

/**
 * The apps/web CLIENT-STORAGE port (R5b): a NEW per-plugin IndexedDB key/value
 * store keyed by `pluginId`, driving the SDK's neutral `createClientStorage`
 * capability (`figma.clientStorage.getAsync` / `setAsync` / `keysAsync` /
 * `deleteAsync`). Penpot has no clientStorage — its façade never constructs the
 * capability (a loud `Unimplemented('penpot.clientStorage')`).
 *
 * ISOLATION is structural: each plugin gets its OWN IndexedDB database
 * (`plugin-storage:${pluginId}`), so two plugins can never read each other's
 * keys — even under identical key names. A tiny hand-rolled promisified wrapper
 * (no `idb` / `idb-keyval` dependency — the repo already ships raw IndexedDB via
 * y-indexeddb). The per-value size cap is enforced ONE layer up by
 * `createClientStorage` (a never-silent `ClientStorageQuotaError`); this port
 * only stores + reads structured-clonable values.
 */

const STORE = 'kv';

/** Canonical IndexedDB database name for a plugin's private KV store. */
export function pluginStorageDbName(pluginId: string): string {
  return `plugin-storage:${pluginId}`;
}

function openDb(pluginId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(pluginStorageDbName(pluginId), 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function runRequest<T>(pluginId: string, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb(pluginId).then(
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

/** Build the per-plugin {@link KVPort}. Every call scopes to `pluginId`'s own DB. */
export function createClientStoragePort(pluginId: string): KVPort {
  return {
    get: (key) => runRequest<unknown>(pluginId, 'readonly', (s) => s.get(key)).then((v) => v ?? undefined),
    set: (key, value) => runRequest(pluginId, 'readwrite', (s) => s.put(value, key)).then(() => undefined),
    keys: () => runRequest<IDBValidKey[]>(pluginId, 'readonly', (s) => s.getAllKeys()).then((ks) => ks.map(String)),
    delete: (key) => runRequest(pluginId, 'readwrite', (s) => s.delete(key)).then(() => undefined),
  };
}
