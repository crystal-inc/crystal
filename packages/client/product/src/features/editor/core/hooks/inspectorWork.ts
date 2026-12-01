import { useSyncExternalStore } from 'react';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';

// Color and behavior aggregation can both run on one selection. Leave most
// of the main-thread frame budget to canvas input, layout and presentation.
const INSPECTOR_SLICE_MS = 2;

type Snapshot<T> = { readonly value: T } | { readonly error: unknown };

export function createInspectorWork<T>(
  start: () => Generator<void, T>,
  sourceVersion: () => string,
) {
  // One committed hook owns one result. Unsubscribe cancels the active walk;
  // a replacement request cannot publish into this store.
  let snapshot: Snapshot<T> | undefined;
  let publishedVersion: string | undefined;

  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      let version = sourceVersion();
      let work: Generator<void, T> | undefined;
      const fail = (error: unknown) => {
        if (!work) return;
        work = undefined;
        publishedVersion = version;
        snapshot = { error };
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
              snapshot = { value: step.value };
              notify();
              return;
            }
          } while (performance.now() < deadline);
          void MAIN_THREAD_WRITE_SLICES.yield().then(run, fail);
        } catch (error) {
          fail(error);
        }
      };
      if (publishedVersion !== version) {
        snapshot = undefined;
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
) {
  const snapshot = useSyncExternalStore(
    work.subscribe,
    work.getSnapshot,
    work.getSnapshot,
  );
  if (snapshot && 'error' in snapshot) throw snapshot.error;
  return snapshot?.value;
}
