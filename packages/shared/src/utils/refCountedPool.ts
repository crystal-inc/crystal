/**
 * Generic ref-counted resource pool — share one instance per key across
 * concurrent acquirers, defer teardown briefly so a release-then-reacquire
 * (the React 19 StrictMode unmount→remount pattern) reuses the same
 * instance instead of building a fresh one.
 *
 * Intended for resources whose construction is expensive enough that
 * tearing down and rebuilding within milliseconds would be visible to the
 * user — e.g. a `WorkspaceDoc` (IDB connection + Y.Doc hydration).
 */

interface PoolEntry<T> {
  promise: Promise<T>;
  holders: number;
  pendingTeardown?: {
    timer: ReturnType<typeof setTimeout>;
    waiters: Set<() => void>;
  };
}

export interface RefCountedPool<T> {
  /** Returns the existing in-flight resource (bumping holder count) or
   *  starts a new one via `factory`. Cancels a pending teardown if the
   *  release window hasn't elapsed. */
  acquire(key: string, factory: () => Promise<T>): Promise<T>;
  /** Decrements the holder count. When it hits zero, schedules `teardown`
   *  to run after the configured defer window — unless a fresh `acquire`
   *  arrives first, in which case the teardown is cancelled and the
   *  instance is reused. The returned promise resolves when teardown has
   *  actually run (or immediately if this release wasn't the last). */
  release(key: string, teardown: () => Promise<void> | void): Promise<void>;
}

export function createRefCountedPool<T>(deferMs = 100): RefCountedPool<T> {
  const entries = new Map<string, PoolEntry<T>>();

  return {
    acquire(key, factory) {
      const existing = entries.get(key);
      if (existing) {
        existing.holders += 1;
        settlePendingTeardown(existing, true);
        return existing.promise;
      }
      const promise = factory();
      const entry: PoolEntry<T> = { promise, holders: 1 };
      entries.set(key, entry);
      // If the factory rejects, evict the entry so the next `acquire`
      // retries instead of permanently returning the rejected promise.
      promise.catch(() => {
        const current = entries.get(key);
        if (current?.promise === promise) {
          entries.delete(key);
          settlePendingTeardown(current, true);
        }
      });
      return promise;
    },

    release(key, teardown) {
      const entry = entries.get(key);
      if (!entry) return runTeardown(key, teardown);

      entry.holders -= 1;
      if (entry.holders > 0) return Promise.resolve();
      if (entry.holders < 0) {
        // eslint-disable-next-line no-console
        console.warn(
          `[refCountedPool] over-release detected for key="${key}" — caller released more times than acquired`,
        );
        entry.holders = 0;
      }

      if (entry.pendingTeardown) {
        return new Promise<void>((resolve) => {
          entry.pendingTeardown?.waiters.add(resolve);
        });
      }

      return new Promise<void>((resolve) => {
        const waiters = new Set<() => void>([resolve]);
        const timer = setTimeout(() => {
          const cur = entries.get(key);
          if (!cur || cur !== entry || cur.holders > 0) {
            settlePendingTeardown(entry, false);
            return;
          }
          entries.delete(key);
          entry.pendingTeardown = undefined;
          void runTeardown(key, teardown).then(() => {
            for (const waiter of waiters) waiter();
            waiters.clear();
          });
        }, deferMs);
        entry.pendingTeardown = { timer, waiters };
      });
    },
  };
}

function settlePendingTeardown<T>(
  entry: PoolEntry<T>,
  cancelTimer: boolean,
): void {
  const pending = entry.pendingTeardown;
  if (!pending) return;
  entry.pendingTeardown = undefined;
  if (cancelTimer) clearTimeout(pending.timer);
  for (const waiter of pending.waiters) waiter();
  pending.waiters.clear();
}

/** Runs the caller's teardown, surfacing any error to the console without
 *  rejecting — destroy() callers are usually fire-and-forget so a rejected
 *  promise would become an unhandled rejection. */
async function runTeardown(
  key: string,
  teardown: () => Promise<void> | void,
): Promise<void> {
  try {
    await teardown();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[refCountedPool] teardown failed for key="${key}"`, err);
  }
}
