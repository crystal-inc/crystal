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

  /**
   * Starts from the contents of `from`, sharing them: `from` must not change afterwards. Setting
   * a few entries and taking a snapshot makes a new version of a large map without copying it.
   */
  constructor(from?: ReadonlyMap<K, V>) {
    if (!from) return;
    const { base, changes } = partsOf(from);
    this.base = base;
    this.changes = new Map(changes);
    this.count = from.size;
  }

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
    if (outgrown(this.changes.size, this.count)) {
      this.base = flatten(this.base, this.changes);
      this.changes = new Map();
    }
    if (this.changes.size === 0) return this.base;
    return new MapSnapshot(this.base, new Map(this.changes), this.count);
  }
}

/** Whether this many changes are worth folding into a map of `count` entries. */
const outgrown = (changes: number, count: number): boolean =>
  changes > 64 + Math.sqrt(count);

/** What `map` is made of: a snapshot's base and changes, any other map itself. */
const partsOf = <K, V>(map: ReadonlyMap<K, V>) =>
  map instanceof MapSnapshot
    ? (map as MapSnapshot<K, V>)
    : { base: map, changes: new Map<K, Entry<V>>() };

/**
 * The keys at which two maps do not hold the same value (by identity), those only one of them has
 * included: in the order of `to`, then the ones only `from` has. Versions of one map that share
 * their base compare only the values that changed since; naming several changed in place, or
 * several gone, in order still walks the keys of the base once.
 */
export function differingKeys<K, V>(
  from: ReadonlyMap<K, V>,
  to: ReadonlyMap<K, V>,
): K[] {
  if (from === to) return [];
  const a = partsOf(from);
  const b = partsOf(to);
  const differs = (key: K) =>
    from.has(key) !== to.has(key) || from.get(key) !== to.get(key);
  if (a.base !== b.base) {
    const keys: K[] = [];
    for (const [key, value] of to)
      if (from.get(key) !== value || !from.has(key)) keys.push(key);
    for (const key of from.keys()) if (!to.has(key)) keys.push(key);
    return keys;
  }
  const inPlace = new Set<K>();
  const last: K[] = [];
  const gone = new Set<K>();
  for (const key of new Set([...a.changes.keys(), ...b.changes.keys()])) {
    if (!differs(key)) continue;
    if (!to.has(key)) gone.add(key);
    else if (!movedIn(b.changes, key)) inPlace.add(key);
  }
  for (const key of b.changes.keys())
    if (movedIn(b.changes, key) && differs(key)) last.push(key);
  return [...inOrder(b, inPlace), ...last, ...inOrder(a, gone)];
}

const movedIn = <K, V>(changes: ReadonlyMap<K, Entry<V>>, key: K): boolean => {
  const entry = changes.get(key);
  return entry !== undefined && !entry.removed && entry.moved;
};

/** `keys` in the order the map made of these parts iterates; its base is walked only for several. */
function inOrder<K, V>(
  parts: Pick<MapSnapshot<K, V>, 'base' | 'changes'>,
  keys: ReadonlySet<K>,
): K[] {
  if (keys.size < 2) return [...keys];
  const ordered: K[] = [];
  for (const key of parts.base.keys())
    if (keys.has(key) && !movedIn(parts.changes, key)) ordered.push(key);
  for (const key of parts.changes.keys())
    if (keys.has(key) && movedIn(parts.changes, key)) ordered.push(key);
  return ordered;
}

class MapSnapshot<K, V> implements ReadonlyMap<K, V> {
  readonly base: ReadonlyMap<K, V>;
  readonly changes: ReadonlyMap<K, Entry<V>>;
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
    const flat = flatten(this.base, this.changes);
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

/** The map these parts make: a native copy of the base, then the changes; a moved key goes last. */
function flatten<K, V>(
  base: ReadonlyMap<K, V>,
  changes: ReadonlyMap<K, Entry<V>>,
): Map<K, V> {
  const flat = new Map(base);
  for (const [key, entry] of changes) {
    if (entry.removed || entry.moved) flat.delete(key);
    if (!entry.removed) flat.set(key, entry.value);
  }
  return flat;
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
