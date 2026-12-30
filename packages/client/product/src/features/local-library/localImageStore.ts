import { createCacheScope, sha256Async } from '@repo/shared';
import type { WorkspaceImageStore } from '@repo/workspace';
import type {
  KeyedValueStore,
  WorkspaceCommitPreparation,
} from '@repo/workspace/persistence';

const MAX_PENDING_BYTES = 64 * 1024 * 1024;
const MAX_CACHED_BYTES = 32 * 1024 * 1024;
interface PendingImage {
  readonly bytes: Uint8Array<ArrayBuffer>;
  writing: Promise<void> | null;
}
export type LocalImageStore = WorkspaceImageStore &
  WorkspaceCommitPreparation & {
    flush(): Promise<void>;
    dispose(): void;
  };

/** One acquired native document; its values port already owns account/library isolation. */
export function createLocalImageStore(
  values: KeyedValueStore,
  workspaceId: string,
): LocalImageStore {
  // Verified durable bodies, valid for this owner's lifetime; FIFO, <=64 entries and32MiB.
  const scope = createCacheScope();
  const loaded = scope.map<string, Uint8Array>();
  // Canonical unfinished writes: never evicted, at most64MiB, retained after IO failure.
  const pending = new Map<string, PendingImage>();
  let pendingBytes = 0,
    cachedBytes = 0,
    disposed = false;
  const storageKey = (key: string) =>
    `local-image:${JSON.stringify([workspaceId, key])}`;
  const assertLive = () => {
    if (disposed) throw new DOMException('Image owner retired', 'AbortError');
  };
  /** Natively and away from the editor's thread: a photo takes 30 ms in script. */
  const matches = async (key: string, bytes: Uint8Array<ArrayBuffer>) =>
    (await sha256Async(bytes)) === key;
  const mismatch = () => new Error('Local image checksum mismatch');
  const remember = (key: string, bytes: Uint8Array) => {
    if (bytes.byteLength > MAX_CACHED_BYTES) return;
    const previous = loaded.get(key);
    if (previous) {
      cachedBytes -= previous.byteLength;
      loaded.delete(key);
    }
    while (
      loaded.size >= 64 ||
      cachedBytes + bytes.byteLength > MAX_CACHED_BYTES
    ) {
      const oldest = loaded.keys().next().value;
      if (oldest === undefined) break;
      cachedBytes -= loaded.get(oldest)!.byteLength;
      loaded.delete(oldest);
    }
    loaded.set(key, bytes);
    cachedBytes += bytes.byteLength;
  };
  const settle = (key: string, record: PendingImage) => {
    if (pending.get(key) !== record) return;
    pending.delete(key);
    pendingBytes -= record.bytes.byteLength;
  };
  const write = (key: string, record: PendingImage): Promise<void> => {
    if (record.writing) return record.writing;
    const token = scope.capture();
    const work = (async () => {
      if (!(await matches(key, record.bytes))) {
        // Bytes under a key that is not theirs can never be written.
        settle(key, record);
        throw mismatch();
      }
      await values.put(storageKey(key), record.bytes);
      if (!scope.isCurrent(token))
        throw new DOMException('Image owner retired', 'AbortError');
      remember(key, record.bytes);
      settle(key, record);
    })().finally(() => {
      if (record.writing === work) record.writing = null;
    });
    record.writing = work;
    void work.catch(() => {});
    return work;
  };
  const flush = async () => {
    assertLive();
    while (pending.size)
      await Promise.all(
        [...pending].map(([key, record]) => write(key, record)),
      );
  };
  return {
    peek(key) {
      return (
        pending.get(key)?.bytes.slice() ?? loaded.get(key)?.slice() ?? null
      );
    },
    put(key, bytes) {
      assertLive();
      if (pending.has(key) || loaded.has(key)) return;
      if (pendingBytes + bytes.byteLength > MAX_PENDING_BYTES)
        throw Object.assign(
          new Error('Local images exceed the pending-data limit'),
          {
            userMessage: `Local image writes exceed the ${MAX_PENDING_BYTES / 1024 / 1024} MiB limit. Try smaller images.`,
          },
        );
      const record = { bytes: bytes.slice(), writing: null };
      pending.set(key, record);
      pendingBytes += bytes.byteLength;
      void write(key, record);
    },
    room(byteLength) {
      assertLive();
      // Bytes that never fit are for `put` to refuse, with the limit it names.
      if (!pending.size || pendingBytes + byteLength <= MAX_PENDING_BYTES)
        return null;
      return Promise.race(
        [...pending].map(([key, record]) => write(key, record)),
      );
    },
    async load(key) {
      assertLive();
      const held = pending.get(key)?.bytes ?? loaded.get(key);
      if (held) return held.slice();
      const token = scope.capture();
      const bytes = await values.get<Uint8Array<ArrayBuffer>>(storageKey(key));
      if (!scope.isCurrent(token))
        throw new DOMException('Image owner retired', 'AbortError');
      if (!bytes) return null;
      if (!(bytes instanceof Uint8Array))
        throw new Error('Invalid local image body');
      const valid = await matches(key, bytes);
      if (!scope.isCurrent(token))
        throw new DOMException('Image owner retired', 'AbortError');
      if (!valid) throw mismatch();
      remember(key, bytes.slice());
      return bytes.slice();
    },
    pending: () => pending.size > 0,
    prepare: flush,
    flush,
    dispose() {
      if (disposed) return;
      if (pending.size)
        throw new Error('Local image writes must drain before disposal');
      disposed = true;
      scope.dispose();
      cachedBytes = 0;
    },
  };
}
