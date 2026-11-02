/**
 * The device's copy of document images, so a document opened offline still
 * shows them. Rows are scoped to the signed-in account: another account on
 * this device never reads images of a document it was not given.
 *
 * Bytes are stored as byte arrays, the representation every WebKit origin can
 * persist (the document outbox learned that Blob storage is not universal).
 */
export interface DocumentImageCache {
  read(workspaceId: string, key: string): Promise<Uint8Array | null>;
  write(workspaceId: string, key: string, bytes: Uint8Array): Promise<void>;
  close(): void;
}

const STORE = 'images';

export function openDocumentImageCache(input: {
  accountId: string;
  indexedDB?: IDBFactory;
  name?: string;
}): DocumentImageCache {
  const factory = input.indexedDB ?? globalThis.indexedDB;
  // Deletion/upgrading retires this session handle just like explicit close;
  // it must not reopen the database while another owner is resetting storage.
  let closed = false;
  const opened: Promise<IDBDatabase | null> = factory
    ? new Promise((resolve) => {
        const request = factory.open(
          input.name ?? 'crystal-document-images',
          1,
        );
        request.onupgradeneeded = () => {
          request.result.createObjectStore(STORE);
        };
        request.onsuccess = () => {
          const database = request.result;
          if (closed) {
            database.close();
            resolve(null);
            return;
          }
          database.onversionchange = () => {
            closed = true;
            database.close();
          };
          resolve(database);
        };
        // A cache that cannot open degrades to the network, never to a failure.
        request.onerror = () => resolve(null);
        request.onblocked = () => {
          closed = true;
          resolve(null);
        };
      })
    : Promise.resolve(null);
  const id = (workspaceId: string, key: string) =>
    JSON.stringify([input.accountId, workspaceId, key]);
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest | null,
    fallback: T,
  ): Promise<T> => {
    const database = await opened;
    if (closed || !database) return fallback;
    return new Promise<T>((resolve) => {
      try {
        const transaction = database.transaction(STORE, mode);
        const request = work(transaction.objectStore(STORE));
        transaction.oncomplete = () =>
          resolve((request?.result as T | undefined) ?? fallback);
        transaction.onerror = () => resolve(fallback);
        transaction.onabort = () => resolve(fallback);
      } catch {
        resolve(fallback);
      }
    });
  };
  return {
    async read(workspaceId, key) {
      const value = await run<unknown>(
        'readonly',
        (store) => store.get(id(workspaceId, key)),
        null,
      );
      return value instanceof Uint8Array ? value : null;
    },
    async write(workspaceId, key, bytes) {
      await run(
        'readwrite',
        (store) => store.put(bytes, id(workspaceId, key)),
        undefined,
      );
    },
    close() {
      closed = true;
      void opened.then((database) => database?.close());
    },
  };
}
