import type {
  WorkspaceEventsLike,
  SelectionChangedEventLike,
  PageChangedEventLike,
  NodeAddedEventLike,
  NodeChangedEventLike,
  NodeRemovedEventLike,
} from '../../../src/frontends/runtime/ports';

/** Flush all pending microtasks (and the events hub's batch-flush microtask). */
export const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/**
 * A push-driven fake `AsyncIterable` factory — the INVERSE shape of
 * a legacy `makeAsyncStream` adapter (callback → iterable) — that additionally
 * tracks `started` (a consumer began iterating) and `ended` (the iterator was
 * torn down via signal abort or `return()`), so tests can assert lazy start +
 * leak-free teardown.
 */
export function fakeStream<T>() {
  let started = 0;
  let ended = 0;
  const pushers = new Set<(e: T) => void>();

  function iterable(signal?: AbortSignal): AsyncIterable<T> {
    return {
      [Symbol.asyncIterator](): AsyncIterator<T> {
        started++;
        const queue: T[] = [];
        const waiters: Array<(r: IteratorResult<T>) => void> = [];
        let done = false;
        const push = (e: T): void => {
          if (done) return;
          const w = waiters.shift();
          if (w) w({ value: e, done: false });
          else queue.push(e);
        };
        const finish = (): void => {
          if (done) return;
          done = true;
          ended++;
          pushers.delete(push);
          while (waiters.length)
            waiters.shift()!({ value: undefined as never, done: true });
        };
        pushers.add(push);
        if (signal) {
          if (signal.aborted) finish();
          else signal.addEventListener('abort', finish, { once: true });
        }
        return {
          async next(): Promise<IteratorResult<T>> {
            if (queue.length) return { value: queue.shift()!, done: false };
            if (done) return { value: undefined as never, done: true };
            return new Promise<IteratorResult<T>>((resolve) =>
              waiters.push(resolve),
            );
          },
          async return(): Promise<IteratorResult<T>> {
            finish();
            return { value: undefined as never, done: true };
          },
        };
      },
    };
  }

  return {
    iterable,
    push: (e: T): void => {
      for (const p of [...pushers]) p(e);
    },
    get started() {
      return started;
    },
    get ended() {
      return ended;
    },
  };
}

/** A fake `WorkspaceEventsLike` with a push handle + start/end counters per stream. */
export function makeFakeEvents() {
  const sel = fakeStream<SelectionChangedEventLike>();
  const page = fakeStream<PageChangedEventLike>();
  const added = fakeStream<NodeAddedEventLike>();
  const changed = fakeStream<NodeChangedEventLike>();
  const removed = fakeStream<NodeRemovedEventLike>();
  const events: WorkspaceEventsLike = {
    selectionChanged: (opts) => sel.iterable(opts?.signal),
    pageChanged: (opts) => page.iterable(opts?.signal),
    nodeAdded: (_f, opts) => added.iterable(opts?.signal),
    nodeChanged: (_f, opts) => changed.iterable(opts?.signal),
    nodeRemoved: (_f, opts) => removed.iterable(opts?.signal),
  };
  return { events, sel, page, added, changed, removed };
}
