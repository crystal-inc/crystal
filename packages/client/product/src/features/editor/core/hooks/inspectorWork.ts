import { useCallback, useSyncExternalStore } from 'react';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';

// Color and behavior aggregation can both run on one selection. Leave most
// of the main-thread frame budget to canvas input, layout and presentation.
const INSPECTOR_SLICE_MS = 2;

type Snapshot<T> = { readonly request: object | undefined } & (
  | { readonly value: T }
  | { readonly error: unknown }
);

export function createInspectorWork<T>(
  start: () => Generator<void, T>,
  sourceVersion: () => string,
) {
  // The mounted consumer owns the last completed result for this scope.
  // Unsubscribe cancels the active walk; the next request can keep that result.
  let snapshot: Snapshot<T> | undefined;
  let publishedVersion: string | undefined;

  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void, request?: object) {
      let version = sourceVersion();
      let work: Generator<void, T> | undefined;
      const fail = (error: unknown) => {
        if (!work) return;
        work = undefined;
        publishedVersion = version;
        snapshot = { request, error };
        notify();
      };
      const run = () => {
        if (!work) return;
        try {
          const current = sourceVersion();
          if (current !== version) {
            work = start();
            version = current;
          }
          const deadline = performance.now() + INSPECTOR_SLICE_MS;
          do {
            const step = work.next();
            if (step.done) {
              work = undefined;
              publishedVersion = version;
              snapshot = { request, value: step.value };
              notify();
              return;
            }
          } while (performance.now() < deadline);
          void MAIN_THREAD_WRITE_SLICES.yield().then(run, fail);
        } catch (error) {
          fail(error);
        }
      };
      if (publishedVersion !== version || snapshot?.request !== request) {
        work = start();
        run();
      }
      return () => {
        work = undefined;
      };
    },
  };
}

export function useInspectorWork<T>(
  work: ReturnType<typeof createInspectorWork<T>>,
  request?: object,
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
  const pending = snapshot === undefined || snapshot.request !== request;
  if (!pending && snapshot && 'error' in snapshot) throw snapshot.error;
  return {
    value: snapshot && 'value' in snapshot ? snapshot.value : undefined,
    pending,
  };
}
