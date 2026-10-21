import { createCacheScope, isStoredImageKey } from '@repo/shared';
import type {
  WorkspaceImageStore,
  WorkspaceImageStoreProvider,
} from '@repo/workspace';
import type { DocumentImageCache } from './documentImageCache';

/** Reads one image of one document from the server; `null` when it has none. */
export type DocumentImageFetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

/** Bytes kept in memory for synchronous reads, across every document. */
export const DOCUMENT_IMAGE_MEMORY_BYTES = 64 * 1024 * 1024;

export interface DocumentImageStores {
  readonly provider: WorkspaceImageStoreProvider;
  dispose(): void;
}

/**
 * One account's document images: memory, then this device's cache, then the
 * server. New bytes go to the cache and, in the same synchronous step, to the
 * document sync outbox, which publishes them before any update naming them.
 */
export function createDocumentImageStores(input: {
  baseUrl: string;
  fetch: DocumentImageFetch;
  /** Headers that prove how this device reached the document (its share link). */
  originHeaders?(workspaceId: string): Record<string, string>;
  cache: DocumentImageCache;
  /** Called synchronously from `put`; the caller's reservation order is the outbox's. */
  enqueue(workspaceId: string, key: string, bytes: Uint8Array): Promise<void>;
  onEnqueueError?(error: unknown): void;
  memoryBytes?: number;
}): DocumentImageStores {
  // Owner: this account's session. Valid for its lifetime: a key names
  // immutable bytes. Capacity: `memoryBytes`, oldest read evicted first.
  const scope = createCacheScope();
  const budget = input.memoryBytes ?? DOCUMENT_IMAGE_MEMORY_BYTES;
  const memory = new Map<string, Uint8Array>();
  let held = 0;
  scope.own(() => {
    memory.clear();
    held = 0;
  });
  const remember = (id: string, bytes: Uint8Array) => {
    const previous = memory.get(id);
    if (previous) {
      memory.delete(id);
      held -= previous.byteLength;
    }
    if (bytes.byteLength > budget) return;
    memory.set(id, bytes);
    held += bytes.byteLength;
    for (const [oldest, value] of memory) {
      if (held <= budget) break;
      memory.delete(oldest);
      held -= value.byteLength;
    }
  };
  const recall = (id: string) => {
    const bytes = memory.get(id);
    if (bytes) {
      memory.delete(id);
      memory.set(id, bytes);
    }
    return bytes ?? null;
  };
  const inFlight = new Map<string, Promise<Uint8Array | null>>();
  const base = new URL(input.baseUrl);

  async function fetchRemote(workspaceId: string, key: string) {
    const url = new URL(
      `/rpc/documents/${encodeURIComponent(workspaceId)}/images/${key}`,
      base,
    );
    const response = await input.fetch(url, {
      method: 'GET',
      headers: input.originHeaders?.(workspaceId) ?? {},
    });
    if (response.status === 404) return null;
    if (!response.ok)
      throw Object.assign(new Error('Could not load an image of this document.'), {
        status: response.status,
      });
    return new Uint8Array(await response.arrayBuffer());
  }

  const stores = new Map<string, WorkspaceImageStore>();
  const storeFor = (workspaceId: string): WorkspaceImageStore => {
    const known = stores.get(workspaceId);
    if (known) return known;
    const id = (key: string) => `${workspaceId}\u0000${key}`;
    const store: WorkspaceImageStore = {
      peek: (key) => recall(id(key)),
      put(key, bytes) {
        if (scope.disposed || !isStoredImageKey(key)) return;
        remember(id(key), bytes);
        void input.cache.write(workspaceId, key, bytes);
        input.enqueue(workspaceId, key, bytes).catch((error: unknown) => {
          input.onEnqueueError?.(error);
        });
      },
      load(key) {
        const known = recall(id(key));
        if (known) return Promise.resolve(known);
        const pending = inFlight.get(id(key));
        if (pending) return pending;
        const generation = scope.capture();
        const work = (async () => {
          const cached = await input.cache.read(workspaceId, key);
          const bytes = cached ?? (await fetchRemote(workspaceId, key));
          if (bytes && scope.isCurrent(generation)) {
            remember(id(key), bytes);
            if (!cached) void input.cache.write(workspaceId, key, bytes);
          }
          return bytes;
        })().finally(() => inFlight.delete(id(key)));
        inFlight.set(id(key), work);
        return work;
      },
    };
    stores.set(workspaceId, store);
    return store;
  };
  scope.own(() => {
    stores.clear();
    inFlight.clear();
  });

  return {
    provider: (workspaceId) => (scope.disposed ? null : storeFor(workspaceId)),
    dispose() {
      scope.dispose();
      input.cache.close();
    },
  };
}
