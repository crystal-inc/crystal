/**
 * This device's pictures of the pages of the files it opened, so the split
 * picker can show every page at once instead of baking it on open. Rows are
 * scoped to the signed-in account, like the device's scene mirrors.
 */
export interface StoredPageThumbnail {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly savedAt: number;
  /** Width over height of the picture. */
  readonly aspect: number;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export interface PageThumbnailStore {
  readAll(workspaceId: string): Promise<StoredPageThumbnail[]>;
  write(thumbnail: StoredPageThumbnail): Promise<void>;
  remove(workspaceId: string, pageId: string): Promise<void>;
  close(): void;
}

const THUMBNAILS = 'thumbnails';

export function openPageThumbnailStore(input: {
  accountId: string;
  indexedDB?: IDBFactory;
  name?: string;
}): PageThumbnailStore {
  const factory = input.indexedDB ?? globalThis.indexedDB;
  const opened: Promise<IDBDatabase | null> = factory
    ? new Promise((resolve) => {
        const request = factory.open(
          input.name ?? 'crystal-page-thumbnails',
          1,
        );
        request.onupgradeneeded = () => {
          request.result.createObjectStore(THUMBNAILS);
        };
        request.onsuccess = () => resolve(request.result);
        // A picture that cannot be kept is baked again when it is needed.
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      })
    : Promise.resolve(null);
  const key = (workspaceId: string, pageId: string) =>
    JSON.stringify([input.accountId, workspaceId, pageId]);
  const prefix = (workspaceId: string) =>
    JSON.stringify([input.accountId, workspaceId]).slice(0, -1) + ',';

  const transact = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore, done: (value: T) => void) => void,
    fallback: T,
  ): Promise<T> => {
    const database = await opened;
    if (!database) return fallback;
    return new Promise<T>((resolve) => {
      let result = fallback;
      try {
        const transaction = database.transaction(THUMBNAILS, mode);
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => resolve(fallback);
        transaction.onabort = () => resolve(fallback);
        work(transaction.objectStore(THUMBNAILS), (value) => {
          result = value;
        });
      } catch {
        resolve(fallback);
      }
    });
  };

  return {
    readAll: (workspaceId) =>
      transact<StoredPageThumbnail[]>(
        'readonly',
        (store, done) => {
          const start = prefix(workspaceId);
          const request = store.getAll(IDBKeyRange.bound(start, start + '￿'));
          request.onsuccess = () =>
            done(request.result as StoredPageThumbnail[]);
        },
        [],
      ),
    write: (thumbnail) =>
      transact<void>(
        'readwrite',
        (store) => {
          store.put(thumbnail, key(thumbnail.workspaceId, thumbnail.pageId));
        },
        undefined,
      ),
    remove: (workspaceId, pageId) =>
      transact<void>(
        'readwrite',
        (store) => {
          store.delete(key(workspaceId, pageId));
        },
        undefined,
      ),
    close() {
      void opened.then((database) => database?.close());
    },
  };
}

let installed: PageThumbnailStore | null = null;

/** The signed-in account's store, while its document sync runs. */
export function getPageThumbnailStore(): PageThumbnailStore | null {
  return installed;
}

/** Install `store` for the account whose sync owns it; returns the uninstall. */
export function installPageThumbnailStore(
  store: PageThumbnailStore,
): () => void {
  installed = store;
  return () => {
    if (installed === store) installed = null;
    store.close();
  };
}
