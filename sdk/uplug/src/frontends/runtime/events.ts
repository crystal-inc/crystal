import type {
  WorkspaceEventsLike,
  SelectionChangedEventLike,
  PageChangedEventLike,
} from './ports';

/**
 * The neutral runtime events hub — the INVERSE of `@repo/ai`'s
 * `bridge/asyncStream.ts` `makeAsyncStream` (which turns a callback into an
 * `AsyncIterable`). Here we pump each of the workspace's `AsyncIterable` event
 * streams back into a classic `on(kind, cb)` / `off(kind, cb)` fan-out — exactly
 * the shape `figma.on(...)` / `penpot.on(...)` expect.
 *
 * Three neutral kinds are the intersection glaze can serve today:
 *   - `selectionchange` ← `selectionChanged`
 *   - `pagechange`      ← `pageChanged`  (figma `currentpagechange` / penpot `pagechange`)
 *   - `documentchange`  ← the three node streams (`nodeAdded` / `nodeChanged` /
 *                          `nodeRemoved`) MERGED into one microtask-batched delta.
 *
 * Loops are LAZY (a stream is subscribed only when the first callback for its
 * kind registers) and torn down when the session `signal` aborts or `dispose()`
 * is called — so a hub that is never subscribed touches zero streams, and every
 * loop is cancelled on teardown (leak-free).
 */

export type NeutralEventKind = 'selectionchange' | 'pagechange' | 'documentchange';

export interface NeutralSelectionChange {
  kind: 'selectionchange';
  selectedIds: readonly string[];
  hoveredId: string | null;
}

export interface NeutralPageChange {
  kind: 'pagechange';
  activePageId: string;
}

/** One entry in a batched document delta. `properties` is present only on `update`. */
export interface NeutralNodeChange {
  type: 'create' | 'delete' | 'update';
  id: string;
  properties?: readonly string[];
}

export interface NeutralDocumentChange {
  kind: 'documentchange';
  changes: readonly NeutralNodeChange[];
}

export interface NeutralEventPayloadMap {
  selectionchange: NeutralSelectionChange;
  pagechange: NeutralPageChange;
  documentchange: NeutralDocumentChange;
}

export type NeutralEventCallback<K extends NeutralEventKind> = (payload: NeutralEventPayloadMap[K]) => void;

export interface EventsHub {
  on<K extends NeutralEventKind>(kind: K, cb: NeutralEventCallback<K>): void;
  off<K extends NeutralEventKind>(kind: K, cb: NeutralEventCallback<K>): void;
  dispose(): void;
}

/** Run a callback, swallowing (never re-throwing) so one bad listener can't break the fan-out or the pump loop. */
function safeCall<T>(cb: (payload: T) => void, payload: T): void {
  try {
    cb(payload);
  } catch {
    // a throwing subscriber must not poison the batch — swallow, like the
    // engine's observer `safeCall`.
  }
}

export function createEventsHub(surfaceEvents: WorkspaceEventsLike, signal: AbortSignal): EventsHub {
  // Internal controller: aborts on dispose() OR when the external session signal fires.
  const ac = new AbortController();
  const abort = () => ac.abort();
  if (signal.aborted) ac.abort();
  else signal.addEventListener('abort', abort, { once: true });

  const listeners: { [K in NeutralEventKind]: Set<NeutralEventCallback<K>> } = {
    selectionchange: new Set(),
    pagechange: new Set(),
    documentchange: new Set(),
  };
  const started: Record<NeutralEventKind, boolean> = {
    selectionchange: false,
    pagechange: false,
    documentchange: false,
  };

  function emit<K extends NeutralEventKind>(kind: K, payload: NeutralEventPayloadMap[K]): void {
    // Snapshot so an `off` during delivery is safe.
    for (const cb of [...listeners[kind]]) safeCall(cb, payload);
  }

  /** Drain one `AsyncIterable` into `onEach` until the stream ends (signal abort / return). */
  async function pump<T>(stream: AsyncIterable<T>, onEach: (ev: T) => void): Promise<void> {
    try {
      for await (const ev of stream) onEach(ev);
    } catch {
      // stream teardown / a rejected iterator — nothing to recover, the loop just ends.
    }
  }

  // ── documentchange: merge the three node streams, microtask-batch the delta ──
  let pending: NeutralNodeChange[] = [];
  let flushScheduled = false;
  function enqueueDocChange(change: NeutralNodeChange): void {
    pending.push(change);
    if (flushScheduled) return;
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      if (pending.length === 0) return;
      const changes = pending;
      pending = [];
      emit('documentchange', { kind: 'documentchange', changes });
    });
  }

  function ensureLoop(kind: NeutralEventKind): void {
    if (started[kind] || ac.signal.aborted) return;
    started[kind] = true;
    const opts = { signal: ac.signal };
    switch (kind) {
      case 'selectionchange':
        void pump(surfaceEvents.selectionChanged(opts), (ev: SelectionChangedEventLike) =>
          emit('selectionchange', {
            kind: 'selectionchange',
            selectedIds: ev.selectedIds,
            hoveredId: ev.hoveredId,
          }),
        );
        break;
      case 'pagechange':
        void pump(surfaceEvents.pageChanged(opts), (ev: PageChangedEventLike) =>
          emit('pagechange', { kind: 'pagechange', activePageId: ev.activePageId }),
        );
        break;
      case 'documentchange':
        void pump(surfaceEvents.nodeAdded(undefined, opts), (ev) =>
          enqueueDocChange({ type: 'create', id: ev.nodeId }),
        );
        void pump(surfaceEvents.nodeRemoved(undefined, opts), (ev) =>
          enqueueDocChange({ type: 'delete', id: ev.nodeId }),
        );
        void pump(surfaceEvents.nodeChanged(undefined, opts), (ev) =>
          enqueueDocChange({ type: 'update', id: ev.nodeId, properties: ev.changedKeys }),
        );
        break;
    }
  }

  return {
    on(kind, cb) {
      listeners[kind].add(cb);
      ensureLoop(kind);
    },
    off(kind, cb) {
      listeners[kind].delete(cb);
    },
    dispose() {
      signal.removeEventListener('abort', abort);
      ac.abort();
    },
  };
}
