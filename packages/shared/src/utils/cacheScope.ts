export interface CacheSlot<T> {
  current: T;
}

export interface CacheScope {
  readonly disposed: boolean;
  map<K, V>(): Map<K, V>;
  /** Map that evicts the oldest insertion when a fixed entry ceiling is crossed. */
  boundedMap<K, V>(maxEntries: number): Map<K, V>;
  set<T>(): Set<T>;
  slot<T>(fallback: T): CacheSlot<T>;
  /** Register an owner-specific cache reset without wrapping its hot-path data. */
  own(clear: () => void): void;
  /** Reset every owned cache while keeping the owner usable. */
  clear(): void;
  /** Clear once and reject creation of further owned caches. */
  dispose(): void;
  /** Token for discarding an asynchronous result after clear/dispose. */
  capture(): number;
  isCurrent(token: number): boolean;
}

interface OwnedCache {
  clear(): void;
}

class BoundedCacheMap<K, V> extends Map<K, V> {
  private readonly maxEntries: number;

  constructor(maxEntries: number) {
    super();
    this.maxEntries = maxEntries;
  }

  override set(key: K, value: V): this {
    super.set(key, value);
    while (this.size > this.maxEntries) {
      const oldest = this.keys().next();
      if (oldest.done) break;
      super.delete(oldest.value);
    }
    return this;
  }
}

/**
 * Owns only cache lifecycle; cached data stays inside the object that created
 * this scope. Map/Set access remains native and allocation-free on hot reads.
 */
export function createCacheScope(): CacheScope {
  const owned: OwnedCache[] = [];
  let disposed = false;
  let revision = 0;

  const register = <T extends OwnedCache>(cache: T): T => {
    if (disposed) throw new Error('Cannot add a cache to a disposed scope');
    owned.push(cache);
    return cache;
  };

  const clearOwned = (): void => {
    revision += 1;
    const failures: unknown[] = [];
    for (let index = owned.length - 1; index >= 0; index -= 1) {
      try {
        owned[index]!.clear();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, 'Failed to clear every owned cache');
    }
  };

  return {
    get disposed() {
      return disposed;
    },
    map: <K, V>() => register(new Map<K, V>()),
    boundedMap: <K, V>(maxEntries: number) => {
      if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0) {
        throw new RangeError('Cache entry limit must be a positive integer');
      }
      return register(new BoundedCacheMap<K, V>(maxEntries));
    },
    set: <T>() => register(new Set<T>()),
    slot: <T>(fallback: T) => {
      const slot: CacheSlot<T> & OwnedCache = {
        current: fallback,
        clear() {
          slot.current = fallback;
        },
      };
      return register(slot);
    },
    own(clear): void {
      register({ clear });
    },
    clear(): void {
      if (disposed) return;
      clearOwned();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      try {
        clearOwned();
      } finally {
        owned.length = 0;
      }
    },
    capture: () => revision,
    isCurrent: (token) => !disposed && token === revision,
  };
}

export interface CachedSnapshotSource<T> {
  getSnapshot(): T;
  subscribe(notify: () => void): () => void;
}

/** One subscribed source owns one derived snapshot. Terminal unsubscribe clears
 * it to the caller's fallback, even if foreign teardown throws. React may
 * subscribe again (StrictMode); that creates a fresh scope. Reads stay stable
 * by the caller's exact equality rule, without changing source subscriptions. */
export function createCachedSnapshotSource<T>(options: {
  readonly read: () => T;
  readonly subscribe: (notify: () => void) => () => void;
  readonly fallback: T;
  readonly equal: (previous: T, next: T) => boolean;
}): CachedSnapshotSource<T> {
  const create = () => {
    const scope = createCacheScope();
    return { scope, snapshot: scope.slot(options.fallback), subscribers: 0 };
  };
  let owned = create();
  return {
    getSnapshot() {
      const lease = owned;
      if (lease.scope.disposed) return options.fallback;
      const token = lease.scope.capture();
      const next = options.read();
      if (lease !== owned || !lease.scope.isCurrent(token))
        return options.fallback;
      const equal = options.equal(lease.snapshot.current, next);
      // Both callbacks can synchronously unsubscribe/remount this source.
      if (lease !== owned || !lease.scope.isCurrent(token))
        return options.fallback;
      if (!equal) lease.snapshot.current = next;
      return lease.snapshot.current;
    },
    subscribe(notify) {
      if (owned.scope.disposed) owned = create();
      const lease = owned;
      lease.subscribers++;
      let active = true;
      const release = () => {
        if (--lease.subscribers === 0) lease.scope.dispose();
      };
      let unsubscribe: () => void;
      try {
        unsubscribe = options.subscribe(() => {
          if (active && !lease.scope.disposed) notify();
        });
      } catch (error) {
        active = false;
        release();
        throw error;
      }
      return () => {
        if (!active) return;
        active = false;
        try {
          unsubscribe();
        } finally {
          release();
        }
      };
    },
  };
}
