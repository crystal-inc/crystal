/** Canonical retired writers survive failed drains; they are not a cache. */
export function createProductSessionLifecycle(forget: () => Promise<void>) {
  type Retirement = {
    retry: () => Promise<void>;
    recover?: () => Promise<void>;
    running?: Promise<void>;
  };
  const pending = new Set<Retirement>();
  const listeners = new Set<() => void>();
  let snapshot: {
    changing: boolean;
    allowOffline: boolean;
    error: Error | null;
  } = { changing: false, allowOffline: true, error: null };
  const publish = (patch: Partial<typeof snapshot>) => {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach((listener) => listener());
  };
  const start = (entry: Retirement) => {
    const running = Promise.resolve().then(entry.retry);
    entry.running = running;
    void running.then(
      () => {
        pending.delete(entry);
      },
      (error) => {
        entry.running = undefined;
        publish({
          error:
            error instanceof Error
              ? error
              : new Error('Local storage is unavailable', { cause: error }),
        });
      },
    );
    return running;
  };
  return {
    report(error: unknown) {
      publish({
        error:
          error instanceof Error
            ? error
            : new Error('Local storage is unavailable', { cause: error }),
      });
    },
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    retain(retry: () => Promise<void>, recover?: () => Promise<void>) {
      const entry = { retry, recover };
      pending.add(entry);
      void start(entry).catch(() => {});
    },
    async exportRecovery() {
      for (const entry of pending) await entry.recover?.();
    },
    beginLocalChange() {
      publish({ changing: true });
    },
    async drain() {
      // React acquisition releases can settle in the microtask after cleanup.
      await Promise.resolve();
      while (pending.size)
        await Promise.all(
          [...pending].map((entry) => entry.running ?? start(entry)),
        );
      if (snapshot.error) publish({ error: null });
    },
    begin() {
      publish({ changing: true, allowOffline: false });
    },
    async beforeChange() {
      if (snapshot.allowOffline) publish({ allowOffline: false });
      await this.drain();
      await forget();
    },
    afterChange() {
      publish({ changing: false });
    },
    verified() {
      if (!snapshot.allowOffline) publish({ allowOffline: true });
    },
  };
}
export type ProductSessionLifecycle = ReturnType<
  typeof createProductSessionLifecycle
>;
