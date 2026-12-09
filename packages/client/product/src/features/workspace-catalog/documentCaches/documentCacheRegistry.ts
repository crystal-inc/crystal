/**
 * Which signed-in session each acquired document cache (an IndexedDB database named by
 * `workspaceDbName(workspaceId, cacheKey)`) belongs to.
 *
 * A cache key is a hash that includes the session, so a database cannot be traced back to its
 * session from its name. This records the owner when the key is decided. One small database per
 * browser profile, outside every document's own database.
 */

export interface DocumentCacheOwner {
  readonly endpoint: string;
  readonly accountId: string;
  readonly sessionId: string;
}

export interface DocumentCacheRecord {
  readonly dbName: string;
  readonly workspaceId: string;
  readonly owner: DocumentCacheOwner;
  /**
   * Set when a database written before this registry existed was first seen: `owner` is then
   * the session it was seen under, not one it is known to belong to. Such a database is kept for
   * that session and only collected after it ends — the worst case is one re-download.
   */
  readonly adopted?: true;
}

export interface DocumentCacheRegistry {
  record(record: DocumentCacheRecord): Promise<void>;
  get(dbName: string): Promise<DocumentCacheRecord | null>;
  remove(dbName: string): Promise<void>;
  list(): Promise<DocumentCacheRecord[]>;
}

const DATABASE = 'crystal-document-cache-registry';
const STORE = 'caches';

export function createDocumentCacheRegistry(
  factory: IDBFactory = indexedDB,
): DocumentCacheRegistry {
  let opened: Promise<IDBDatabase> | null = null;
  const database = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'dbName' });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          opened = null;
        };
        resolve(request.result);
      };
      request.onerror = () => {
        opened = null;
        reject(
          request.error ??
            new Error('Could not open the document cache registry'),
        );
      };
    }));
  const run = async <T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest,
  ): Promise<T> => {
    const db = await database();
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = operation(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result as T);
      transaction.onerror = () => reject(transaction.error ?? request.error);
      transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  };
  return {
    record: (record) => run<void>('readwrite', (store) => store.put(record)),
    get: async (dbName) =>
      (await run<DocumentCacheRecord | undefined>('readonly', (store) =>
        store.get(dbName),
      )) ?? null,
    remove: (dbName) => run<void>('readwrite', (store) => store.delete(dbName)),
    list: () =>
      run<DocumentCacheRecord[]>('readonly', (store) => store.getAll()),
  };
}

let shared: DocumentCacheRegistry | null = null;

/** The profile's registry; created on first use, where IndexedDB exists. */
export function sharedDocumentCacheRegistry(): DocumentCacheRegistry | null {
  if (typeof indexedDB === 'undefined') return null;
  return (shared ??= createDocumentCacheRegistry());
}

/** Record whose session a cache key was decided for. Best effort: a miss is adopted later. */
export function recordDocumentCacheOwner(
  dbName: string,
  workspaceId: string,
  owner: DocumentCacheOwner,
): void {
  void sharedDocumentCacheRegistry()
    ?.record({
      dbName,
      workspaceId,
      owner: {
        endpoint: owner.endpoint,
        accountId: owner.accountId,
        sessionId: owner.sessionId,
      },
    })
    .catch(() => undefined);
}
