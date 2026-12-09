/** A change since the base: the new value, or removal. `moved` entries iterate after the base. */
type Entry<V> =
  | { readonly removed: true }
  | { readonly removed: false; readonly value: V; readonly moved: boolean };

const REMOVED = { removed: true } as const;

/**
 * A mutable map whose snapshots share structure: a snapshot is an immutable base map plus
 * a copy of the changes since it, so publishing one costs the changes, not the map. Once
 * the changes outgrow `64 + √size` they are folded into a fresh base (amortized O(√n) per
 * snapshot). Iteration order matches a native `Map` given the same writes.
 */
export class PersistentMap<K, V> {
  private base: ReadonlyMap<K, V> = new Map();
  private changes = new Map<K, Entry<V>>();
  private count = 0;

  get size(): number {
    return this.count;
  }

  get(key: K): V | undefined {
    return lookup(this.base, this.changes, key);
  }

  has(key: K): boolean {
    const entry = this.changes.get(key);
    return entry ? !entry.removed : this.base.has(key);
  }

  set(key: K, value: V): void {
    const entry = this.changes.get(key);
    if (entry && !entry.removed) {
      // An update keeps its position, as in a native Map.
      this.changes.set(key, { removed: false, value, moved: entry.moved });
    } else if (entry) {
      // Re-adding a removed base key moves it to the end.
      this.count += 1;
      this.changes.delete(key);
      this.changes.set(key, { removed: false, value, moved: true });
    } else if (this.base.has(key)) {
      this.changes.set(key, { removed: false, value, moved: false });
    } else {
      this.count += 1;
      this.changes.set(key, { removed: false, value, moved: true });
    }
  }

  clear(): void {
    this.base = new Map();
    this.changes = new Map();
    this.count = 0;
  }

  delete(key: K): boolean {
    if (!this.has(key)) return false;
    this.count -= 1;
    if (this.base.has(key)) this.changes.set(key, REMOVED);
    else this.changes.delete(key);
    return true;
  }

  *entries(): MapIterator<[K, V]> {
    yield* iterate(this.base, this.changes);
  }

  *keys(): MapIterator<K> {
    for (const [key] of this.entries()) yield key;
  }

  *values(): MapIterator<V> {
    for (const [, value] of this.entries()) yield value;
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }

  /** An immutable view of the current contents; later writes never reach it. */
  snapshot(): ReadonlyMap<K, V> {
    if (this.changes.size > 64 + Math.sqrt(this.count)) {
      this.base = new Map(iterate(this.base, this.changes));
      this.changes = new Map();
    }
    if (this.changes.size === 0) return this.base;
    return new MapSnapshot(this.base, new Map(this.changes), this.count);
  }
}

class MapSnapshot<K, V> implements ReadonlyMap<K, V> {
  private readonly base: ReadonlyMap<K, V>;
  private readonly changes: ReadonlyMap<K, Entry<V>>;
  readonly size: number;
  /** The snapshot flattened on its first full read: it never changes, so every
   * later iteration is a native one. */
  private flat: Map<K, V> | null = null;

  constructor(
    base: ReadonlyMap<K, V>,
    changes: ReadonlyMap<K, Entry<V>>,
    size: number,
  ) {
    this.base = base;
    this.changes = changes;
    this.size = size;
  }

  get(key: K): V | undefined {
    return this.flat
      ? this.flat.get(key)
      : lookup(this.base, this.changes, key);
  }

  has(key: K): boolean {
    if (this.flat) return this.flat.has(key);
    const entry = this.changes.get(key);
    return entry ? !entry.removed : this.base.has(key);
  }

  forEach(
    callback: (value: V, key: K, map: ReadonlyMap<K, V>) => void,
    thisArg?: unknown,
  ): void {
    this.native().forEach((value, key) =>
      callback.call(thisArg, value, key, this),
    );
  }

  entries(): MapIterator<[K, V]> {
    return this.native().entries();
  }

  keys(): MapIterator<K> {
    return this.native().keys();
  }

  values(): MapIterator<V> {
    return this.native().values();
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }

  private native(): ReadonlyMap<K, V> {
    if (this.changes.size === 0) return this.base;
    if (this.flat) return this.flat;
    // A native copy of the base, then the changes: a moved key goes last.
    const flat = new Map(this.base);
    for (const [key, entry] of this.changes) {
      if (entry.removed || entry.moved) flat.delete(key);
      if (!entry.removed) flat.set(key, entry.value);
    }
    this.flat = flat;
    return flat;
  }
}

function lookup<K, V>(
  base: ReadonlyMap<K, V>,
  changes: ReadonlyMap<K, Entry<V>>,
  key: K,
): V | undefined {
  const entry = changes.get(key);
  if (!entry) return base.get(key);
  return entry.removed ? undefined : entry.value;
}

function* iterate<K, V>(
  base: ReadonlyMap<K, V>,
  changes: ReadonlyMap<K, Entry<V>>,
): Generator<[K, V], undefined, unknown> {
  for (const [key, value] of base) {
    const entry = changes.get(key);
    if (!entry) yield [key, value];
    else if (!entry.removed && !entry.moved) yield [key, entry.value];
  }
  for (const [key, entry] of changes)
    if (!entry.removed && entry.moved) yield [key, entry.value];
}
