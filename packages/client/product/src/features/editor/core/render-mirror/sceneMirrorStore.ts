import type { SceneMirrorRecording } from '@repo/renderer/render-core/mirror';

/**
 * This device's last picture of each recently opened file: the scene mirror
 * its canvas was showing, so opening the file again can show that picture at
 * once while the document itself loads.
 *
 * Rows are scoped to the signed-in account, like the device's copy of document
 * images: another account on this device never reads them. Bytes are stored as
 * byte arrays, the representation every WebKit origin can persist.
 */
export interface StoredSceneMirror {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly savedAt: number;
  readonly recording: SceneMirrorRecording;
  /**
   * Where, in the window, the canvas the recording's camera looked through
   * sat (CSS px). The camera means that box: shown anywhere else, the picture
   * would be offset from the file it stands for.
   */
  readonly frame?: SceneMirrorFrame;
}

export interface SceneMirrorFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where the canvas showing a file's picture last looked: a camera move alone,
 * which does not rewrite the picture (megabytes) the way a change does.
 */
export interface StoredSceneMirrorView {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly viewport: NonNullable<SceneMirrorRecording['viewport']>;
  readonly frame: SceneMirrorFrame;
}

export interface SceneMirrorStore {
  /** The picture, shown through the last camera kept for its page. */
  read(workspaceId: string): Promise<StoredSceneMirror | null>;
  write(mirror: StoredSceneMirror): Promise<void>;
  /** Keep `view` for the file's picture; nothing when there is no picture. */
  writeView(view: StoredSceneMirrorView): Promise<void>;
  close(): void;
}

/** Files whose last picture is kept; the oldest is dropped beyond it. */
export const SCENE_MIRRORS_KEPT = 6;

const MIRRORS = 'mirrors';
const INDEX = 'index';

interface IndexRow {
  readonly key: string;
  readonly accountId: string;
  readonly savedAt: number;
  /**
   * The camera kept after the picture (`writeView`). An index row is a few
   * bytes, so a camera move rewrites it instead of the picture; readers that
   * predate it ignore the field, and `write` drops it with the picture it
   * followed.
   */
  readonly view?: {
    readonly pageId: string;
    readonly viewport: StoredSceneMirrorView['viewport'];
    readonly frame: SceneMirrorFrame;
  };
}

const finite = (...values: unknown[]) =>
  values.every((value) => typeof value === 'number' && Number.isFinite(value));

/** The picture through its kept camera, when that camera is for its page and well formed. */
function withKeptView(
  mirror: StoredSceneMirror,
  row: IndexRow | undefined,
): StoredSceneMirror {
  const view = row?.view;
  if (
    !view ||
    view.pageId !== mirror.pageId ||
    !finite(view.viewport?.x, view.viewport?.y, view.viewport?.scale) ||
    !(view.viewport.scale > 0) ||
    !finite(view.frame?.x, view.frame?.y, view.frame?.width, view.frame?.height)
  )
    return mirror;
  return {
    ...mirror,
    recording: { ...mirror.recording, viewport: view.viewport },
    frame: view.frame,
  };
}

export function openSceneMirrorStore(input: {
  accountId: string;
  indexedDB?: IDBFactory;
  name?: string;
  kept?: number;
}): SceneMirrorStore {
  const factory = input.indexedDB ?? globalThis.indexedDB;
  const kept = input.kept ?? SCENE_MIRRORS_KEPT;
  // Deletion/upgrading retires this session handle just like explicit close;
  // it must not reopen the database while another owner is resetting storage.
  let closed = false;
  const opened: Promise<IDBDatabase | null> = factory
    ? new Promise((resolve) => {
        const request = factory.open(input.name ?? 'crystal-scene-mirrors', 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore(MIRRORS);
          request.result.createObjectStore(INDEX);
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
        // A picture that cannot be kept only means opening shows a placeholder.
        request.onerror = () => resolve(null);
        request.onblocked = () => {
          closed = true;
          resolve(null);
        };
      })
    : Promise.resolve(null);
  const key = (workspaceId: string) =>
    JSON.stringify([input.accountId, workspaceId]);

  const transact = async <T>(
    mode: IDBTransactionMode,
    work: (
      mirrors: IDBObjectStore,
      index: IDBObjectStore,
      done: (value: T) => void,
    ) => void,
    fallback: T,
  ): Promise<T> => {
    const database = await opened;
    if (closed || !database) return fallback;
    return new Promise<T>((resolve) => {
      let result = fallback;
      try {
        const transaction = database.transaction([MIRRORS, INDEX], mode);
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => resolve(fallback);
        transaction.onabort = () => resolve(fallback);
        work(
          transaction.objectStore(MIRRORS),
          transaction.objectStore(INDEX),
          (value) => {
            result = value;
          },
        );
      } catch {
        resolve(fallback);
      }
    });
  };

  return {
    read: (workspaceId) =>
      transact<StoredSceneMirror | null>(
        'readonly',
        (mirrors, index, done) => {
          const id = key(workspaceId);
          const request = mirrors.get(id);
          const row = index.get(id);
          // Requests in one transaction complete in order: the row is read last.
          row.onsuccess = () => {
            const mirror = request.result as StoredSceneMirror | undefined;
            done(
              mirror
                ? withKeptView(mirror, row.result as IndexRow | undefined)
                : null,
            );
          };
        },
        null,
      ),
    writeView: (view) =>
      transact<void>(
        'readwrite',
        (_mirrors, index) => {
          const id = key(view.workspaceId);
          const row = index.get(id);
          row.onsuccess = () => {
            const current = row.result as IndexRow | undefined;
            if (!current) return;
            index.put(
              {
                ...current,
                view: {
                  pageId: view.pageId,
                  viewport: view.viewport,
                  frame: view.frame,
                },
              } satisfies IndexRow,
              id,
            );
          };
        },
        undefined,
      ),
    write: (mirror) =>
      transact<void>(
        'readwrite',
        (mirrors, index) => {
          const id = key(mirror.workspaceId);
          mirrors.put(mirror, id);
          index.put(
            { key: id, accountId: input.accountId, savedAt: mirror.savedAt },
            id,
          );
          // Keep the most recent pictures of this account; drop the rest.
          const rows = index.getAll();
          rows.onsuccess = () => {
            const own = (rows.result as IndexRow[])
              .filter((row) => row.accountId === input.accountId)
              .sort((a, b) => b.savedAt - a.savedAt);
            for (const stale of own.slice(kept)) {
              mirrors.delete(stale.key);
              index.delete(stale.key);
            }
          };
        },
        undefined,
      ),
    close() {
      closed = true;
      void opened.then((database) => database?.close());
    },
  };
}

let installed: SceneMirrorStore | null = null;
const waiting = new Set<(store: SceneMirrorStore) => void>();

/** The signed-in account's store, while its document sync runs. */
export function getSceneMirrorStore(): SceneMirrorStore | null {
  return installed;
}

/**
 * The account's store, waiting up to `timeoutMs` for its sync to install it:
 * a file opened as the app starts can mount before the sync has begun.
 */
export function whenSceneMirrorStore(
  timeoutMs: number,
): Promise<SceneMirrorStore | null> {
  if (installed) return Promise.resolve(installed);
  return new Promise((resolve) => {
    const take = (store: SceneMirrorStore) => {
      clearTimeout(timer);
      waiting.delete(take);
      resolve(store);
    };
    const timer = setTimeout(() => {
      waiting.delete(take);
      resolve(null);
    }, timeoutMs);
    waiting.add(take);
  });
}

/** Install `store` for the account whose sync owns it; returns the uninstall. */
export function installSceneMirrorStore(store: SceneMirrorStore): () => void {
  installed = store;
  for (const take of [...waiting]) take(store);
  return () => {
    if (installed === store) installed = null;
    store.close();
  };
}
