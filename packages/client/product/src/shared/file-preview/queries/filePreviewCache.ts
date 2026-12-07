import {
  queryOptions,
  useQuery,
  type QueryClient,
  type Query,
} from '@tanstack/react-query';
import { MAX_FILE_PREVIEW_BYTES } from '../filePreviewKind';

export const PREVIEW_CACHE_RETENTION_MS = 30_000;
export const PREVIEW_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_INACTIVE_DOCUMENTS = 2;

export interface PreviewBytes {
  readonly bytes: ArrayBuffer;
  readonly contentKey: string;
  readonly retainedBytes: number;
}
interface PreviewDocument<T> {
  readonly document: T;
  readonly retainedBytes: number;
  readonly dispose?: () => void;
}

/**
 * The account's QueryClient owns all preview values and async cancellation. Only
 * literal data: snapshots can skip a read. blob: revocation, native no-store
 * grants (including ?mtime URLs), and arbitrary mutable URLs require a fresh
 * successful read before a previously parsed document can be displayed.
 */
export function previewBytesQueryOptions(src: string) {
  const immutable = src.startsWith('data:');
  return queryOptions({
    queryKey: ['file-preview-bytes', src],
    queryFn: async ({ signal }): Promise<PreviewBytes> => {
      const response = await fetch(src, { signal });
      signal.throwIfAborted();
      if (!response.ok) throw new Error('File unavailable');
      const size = Number(response.headers.get('Content-Length'));
      if (size > MAX_FILE_PREVIEW_BYTES) throw new Error('File too large');
      const bytes = await response.arrayBuffer();
      signal.throwIfAborted();
      if (bytes.byteLength > MAX_FILE_PREVIEW_BYTES)
        throw new Error('File too large');
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      signal.throwIfAborted();
      const contentKey = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      return { bytes, contentKey, retainedBytes: bytes.byteLength };
    },
    retry: false,
    gcTime: immutable ? PREVIEW_CACHE_RETENTION_MS : 0,
    staleTime: immutable ? Infinity : 0,
    refetchOnWindowFocus: false,
  });
}

/** Exact content plus full authority/version URL identifies one parsed snapshot. */
export function previewDocumentQueryOptions<T>(
  src: string,
  bytes: PreviewBytes | undefined,
  parse: (bytes: ArrayBuffer, signal: AbortSignal) => Promise<T>,
) {
  return queryOptions({
    queryKey: ['file-preview-docx', src, bytes?.contentKey],
    enabled: !!bytes,
    queryFn: async ({ signal }): Promise<PreviewDocument<T>> => {
      if (!bytes) throw new Error('File unavailable');
      signal.throwIfAborted();
      const document = await parse(bytes.bytes, signal);
      const dispose = hasDispose(document)
        ? () => document.dispose()
        : undefined;
      if (signal.aborted) {
        dispose?.();
        signal.throwIfAborted();
      }
      return {
        document,
        dispose,
        // The query function retains the source buffer as well as the result.
        retainedBytes: bytes.bytes.byteLength + estimateRetainedBytes(document),
      };
    },
    retry: false,
    gcTime: PREVIEW_CACHE_RETENTION_MS,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

export function usePreviewDocument<T>(
  src: string,
  bytes: PreviewBytes | undefined,
  parse: (bytes: ArrayBuffer, signal: AbortSignal) => Promise<T>,
) {
  return useQuery(previewDocumentQueryOptions(src, bytes, parse));
}

function hasDispose(value: unknown): value is { dispose(): void } {
  return (
    !!value &&
    typeof value === 'object' &&
    'dispose' in value &&
    typeof value.dispose === 'function'
  );
}

function isPreview(query: Query) {
  return (
    query.queryKey[0] === 'file-preview-bytes' ||
    query.queryKey[0] === 'file-preview-docx'
  );
}
function payload(query: Query) {
  return query.state.data as
    | PreviewDocument<unknown>
    | PreviewBytes
    | undefined;
}

/**
 * Install at the QueryClient owner; cleanup retires this listener and its data.
 * Inactive retention is at most 30s, 2 parsed documents, and 32MiB of estimated
 * payload + key memory. Observed previews are pinned; they are bounded by the
 * existing 16MiB input limit rather than evicted beneath an open viewer. There
 * is no second value cache or process-wide registry. Query clear/removal aborts
 * reads/parses, and query functions fence results after every asynchronous fill.
 */
export function attachFilePreviewCachePolicy(client: QueryClient) {
  const cache = client.getQueryCache();
  let trimming = false;
  let trimScheduled = false;
  let retired = false;
  const trim = () => {
    if (trimming) return;
    trimming = true;
    try {
      const settled = cache
        .getAll()
        .filter(
          (query) =>
            isPreview(query) &&
            query.getObserversCount() === 0 &&
            query.state.fetchStatus === 'idle',
        );
      // Disabled placeholders and failures still retain the URL and query
      // function (including its input buffer), despite having no cached data.
      for (const query of settled) {
        if (query.state.data === undefined) cache.remove(query);
      }
      const inactive = settled
        .filter((query) => query.state.data !== undefined)
        .sort(
          (left, right) => left.state.dataUpdatedAt - right.state.dataUpdatedAt,
        );
      let size = inactive.reduce((sum, query) => sum + cost(query), 0);
      let documents = inactive.filter(
        (query) => query.queryKey[0] === 'file-preview-docx',
      ).length;
      for (const query of inactive) {
        if (size <= PREVIEW_CACHE_BYTES && documents <= MAX_INACTIVE_DOCUMENTS)
          break;
        size -= cost(query);
        if (query.queryKey[0] === 'file-preview-docx') documents--;
        cache.remove(query);
      }
    } finally {
      trimming = false;
    }
  };
  const scheduleTrim = () => {
    if (trimScheduled || retired) return;
    trimScheduled = true;
    // Query schedules GC in fetch/removeObserver finally blocks. Trim after
    // those finish, so eviction cannot leave a timer retaining a removed value.
    queueMicrotask(() => {
      trimScheduled = false;
      if (!retired) trim();
    });
  };
  const unsubscribe = cache.subscribe((event) => {
    if (!isPreview(event.query)) return;
    if (event.type === 'removed') {
      const data = payload(event.query);
      if (data && 'dispose' in data) data.dispose?.();
      // Cancellation during removal can finish its fetch after destroy() and
      // install one last GC timer. Retire that timer after the finalizer runs.
      queueMicrotask(() => {
        if (cache.get(event.query.queryHash) !== event.query)
          event.query.destroy();
      });
    } else if (event.type === 'observerRemoved' || event.type === 'updated') {
      scheduleTrim();
    }
  });
  trim();
  return () => {
    retired = true;
    // Keep the disposal listener until all owned queries have been retired.
    client.removeQueries({ predicate: isPreview });
    unsubscribe();
  };
}

function cost(query: Query) {
  // Query hashes duplicate string keys, including potentially large data URLs.
  return (
    (payload(query)?.retainedBytes ?? PREVIEW_CACHE_BYTES + 1) +
    query.queryHash.length * 2 +
    256
  );
}

/** Conservative graph estimate, capped once the result cannot be retained. */
function estimateRetainedBytes(value: unknown): number {
  const seen = new WeakSet<object>();
  const pending: unknown[] = [value];
  let size = 0;
  while (pending.length && size <= PREVIEW_CACHE_BYTES) {
    const current = pending.pop();
    if (typeof current === 'string') size += current.length * 2 + 32;
    else if (current && typeof current === 'object') {
      if (seen.has(current)) continue;
      seen.add(current);
      size += 64;
      if (current instanceof ArrayBuffer) size += current.byteLength;
      else if (ArrayBuffer.isView(current)) pending.push(current.buffer);
      else if (current instanceof Map) {
        for (const [key, item] of current) pending.push(key, item);
        size += current.size * 32;
      } else if (current instanceof Set) {
        for (const item of current) pending.push(item);
        size += current.size * 16;
      } else if (
        Array.isArray(current) ||
        Object.getPrototypeOf(current) === Object.prototype ||
        Object.getPrototypeOf(current) === null
      ) {
        for (const key in current) {
          if (!Object.hasOwn(current, key)) continue;
          size += key.length * 2 + 16;
          if (size > PREVIEW_CACHE_BYTES) return size;
          pending.push(Reflect.get(current, key));
        }
      } else return PREVIEW_CACHE_BYTES + 1;
    } else size += 16;
  }
  return size;
}
