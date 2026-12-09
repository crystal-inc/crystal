import { OrderedMap, OrderedSet } from 'immutable';

/**
 * Engine-owned immutable ordered collection boundary.
 *
 * Immutable.js stays private to this module: callers see the standard readonly
 * collection protocols plus explicit path-copy operations.
 */
export class PersistentOrderedMap<K, V> implements ReadonlyMap<K, V> {
  readonly #data: OrderedMap<K, V>;

  private constructor(data: OrderedMap<K, V>) {
    this.#data = data;
    Object.freeze(this);
  }

  static empty<K, V>(): PersistentOrderedMap<K, V> {
    return new PersistentOrderedMap(OrderedMap<K, V>());
  }

  static from<K, V>(
    entries: Iterable<readonly [K, V]>,
  ): PersistentOrderedMap<K, V> {
    return new PersistentOrderedMap(
      OrderedMap<K, V>(
        (function* () {
          for (const [key, value] of entries) yield [key, value] as [K, V];
        })(),
      ),
    );
  }

  get size(): number {
    return this.#data.size;
  }

  get(key: K): V | undefined {
    return this.#data.get(key);
  }

  has(key: K): boolean {
    return this.#data.has(key);
  }

  withEntry(key: K, value: V): PersistentOrderedMap<K, V> {
    if (this.#data.has(key) && Object.is(this.#data.get(key), value))
      return this;
    return new PersistentOrderedMap(this.#data.set(key, value));
  }

  without(key: K): PersistentOrderedMap<K, V> {
    if (!this.#data.has(key)) return this;
    return new PersistentOrderedMap(this.#data.remove(key));
  }

  *entries(): MapIterator<[K, V]> {
    for (const entry of this.#data) yield entry;
  }

  *keys(): MapIterator<K> {
    for (const key of this.#data.keys()) yield key;
  }

  *values(): MapIterator<V> {
    for (const value of this.#data.values()) yield value;
  }

  forEach(
    callbackfn: (value: V, key: K, map: ReadonlyMap<K, V>) => void,
    thisArg?: unknown,
  ): void {
    for (const [key, value] of this.#data)
      callbackfn.call(thisArg, value, key, this);
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
}

export function emptyPersistentOrderedMap<K, V>(): PersistentOrderedMap<K, V> {
  return PersistentOrderedMap.empty<K, V>();
}

export function persistentOrderedMapFrom<K, V>(
  entries: Iterable<readonly [K, V]>,
): PersistentOrderedMap<K, V> {
  return PersistentOrderedMap.from(entries);
}

/** Same path-copy boundary for set-shaped public snapshots. */
export class PersistentOrderedSet<T> implements ReadonlySet<T> {
  readonly #data: OrderedSet<T>;

  private constructor(data: OrderedSet<T>) {
    this.#data = data;
    Object.freeze(this);
  }

  static empty<T>(): PersistentOrderedSet<T> {
    return new PersistentOrderedSet(OrderedSet<T>());
  }

  static from<T>(values: Iterable<T>): PersistentOrderedSet<T> {
    return new PersistentOrderedSet(OrderedSet<T>(values));
  }

  get size(): number {
    return this.#data.size;
  }

  has(value: T): boolean {
    return this.#data.has(value);
  }

  withValue(value: T): PersistentOrderedSet<T> {
    if (this.#data.has(value)) return this;
    return new PersistentOrderedSet(this.#data.add(value));
  }

  without(value: T): PersistentOrderedSet<T> {
    if (!this.#data.has(value)) return this;
    return new PersistentOrderedSet(this.#data.remove(value));
  }

  *entries(): SetIterator<[T, T]> {
    for (const value of this.#data) yield [value, value];
  }

  *keys(): SetIterator<T> {
    for (const value of this.#data) yield value;
  }

  values(): SetIterator<T> {
    return this.keys();
  }

  forEach(
    callbackfn: (value: T, value2: T, set: ReadonlySet<T>) => void,
    thisArg?: unknown,
  ): void {
    for (const value of this.#data)
      callbackfn.call(thisArg, value, value, this);
  }

  [Symbol.iterator](): SetIterator<T> {
    return this.values();
  }
}
