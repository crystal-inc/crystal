import { useCallback, useSyncExternalStore } from 'react';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';

// Color and behavior aggregation can both run on one selection. Leave most
// of the main-thread frame budget to canvas input, layout and presentation.
const INSPECTOR_SLICE_MS = 2;

type Snapshot<T> = { readonly request: unknown } & (
  | { readonly value: T }
  | { readonly error: unknown }
);

interface Walk<T> {
  readonly work: Generator<void, T>;
  readonly request: unknown;
}

/**
 * Sliced aggregation for one inspector reader. `request` is a revision of
 * everything the walk reads, scoped by the reader: it moves only for a change
 * that can alter the result, so a write outside that scope never touches a
 * walk in progress. A walk whose request moves meanwhile still completes; its
 * result is published under the request it started from (so it stays
 * pending) and a fresh walk follows. Under continuous relevant writes the
 * result therefore keeps advancing instead of restarting forever. The last
 * published result stays visible until its replacement lands.
 */
export function createInspectorWork<T>(start: () => Generator<void, T>) {
  let snapshot: Snapshot<T> | undefined;
  let latest: unknown;
  let listener: (() => void) | undefined;
  let active: Walk<T> | undefined;

  const publish = (walk: Walk<T>, result: Snapshot<T>) => {
    active = undefined;
    snapshot = result;
    if (listener && !Object.is(latest, walk.request)) begin(false);
    listener?.();
  };
  const begin = (now: boolean) => {
    const walk: Walk<T> = { work: start(), request: latest };
    active = walk;
    if (now) run(walk);
    else schedule(walk);
  };
  const schedule = (walk: Walk<T>) => {
    MAIN_THREAD_WRITE_SLICES.yield().then(
      () => run(walk),
      (error: unknown) => {
        if (active === walk) publish(walk, { request: walk.request, error });
      },
    );
  };
  const run = (walk: Walk<T>) => {
    if (active !== walk) return;
    // Nobody reads it any more: drop the walk rather than spend frames on it.
    if (!listener) {
      active = undefined;
      return;
    }
    try {
      const deadline = performance.now() + INSPECTOR_SLICE_MS;
      do {
        const step = walk.work.next();
        if (step.done) {
          publish(walk, { request: walk.request, value: step.value });
          return;
        }
      } while (performance.now() < deadline);
      schedule(walk);
    } catch (error) {
      publish(walk, { request: walk.request, error });
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void, request: unknown) {
      listener = notify;
      latest = request;
      if (!active && !(snapshot && Object.is(snapshot.request, request)))
        begin(true);
      return () => {
        if (listener === notify) listener = undefined;
      };
    },
  };
}

export function useInspectorWork<T>(
  work: ReturnType<typeof createInspectorWork<T>>,
  request: unknown,
) {
  const subscribe = useCallback(
    (notify: () => void) => work.subscribe(notify, request),
    [work, request],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    work.getSnapshot,
    work.getSnapshot,
  );
  const pending =
    snapshot === undefined || !Object.is(snapshot.request, request);
  if (!pending && snapshot && 'error' in snapshot) throw snapshot.error;
  return {
    value: snapshot && 'value' in snapshot ? snapshot.value : undefined,
    pending,
  };
}
