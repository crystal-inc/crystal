/** Runtime-enforced ReadonlyMap facade over store-owned mutable state. */
export class ReadonlyMapView<K, V> implements ReadonlyMap<K, V> {
  readonly #source: ReadonlyMap<K, V>;

  constructor(source: ReadonlyMap<K, V>) {
    this.#source = source;
    Object.freeze(this);
  }

  get size(): number { return this.#source.size; }
  get(key: K): V | undefined { return this.#source.get(key); }
  has(key: K): boolean { return this.#source.has(key); }
  entries(): MapIterator<[K, V]> { return this.#source.entries(); }
  keys(): MapIterator<K> { return this.#source.keys(); }
  values(): MapIterator<V> { return this.#source.values(); }
  forEach(callbackfn: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown): void {
    for (const [key, value] of this.#source) callbackfn.call(thisArg, value, key, this);
  }
  [Symbol.iterator](): MapIterator<[K, V]> { return this.#source[Symbol.iterator](); }
}

/** Runtime-enforced ReadonlySet facade over store-owned mutable state. */
export class ReadonlySetView<T> implements ReadonlySet<T> {
  readonly #source: ReadonlySet<T>;

  constructor(source: ReadonlySet<T>) {
    this.#source = source;
    Object.freeze(this);
  }

  get size(): number { return this.#source.size; }
  has(value: T): boolean { return this.#source.has(value); }
  entries(): SetIterator<[T, T]> { return this.#source.entries(); }
  keys(): SetIterator<T> { return this.#source.keys(); }
  values(): SetIterator<T> { return this.#source.values(); }
  forEach(callbackfn: (value: T, value2: T, set: ReadonlySet<T>) => void, thisArg?: unknown): void {
    for (const value of this.#source) callbackfn.call(thisArg, value, value, this);
  }
  [Symbol.iterator](): SetIterator<T> { return this.#source[Symbol.iterator](); }
}
