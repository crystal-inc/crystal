/**
 * A map read as `base` plus a change layer, without copying `base`.
 *
 * `base` must not change while a layer reads it (a published snapshot). The
 * layer obeys native `Map` semantics exactly, including iteration order: a
 * replaced key keeps its place, a new or re-added key goes last. Costs are
 * proportional to the changes: building one is O(changes), `get` / `has` /
 * `size` are O(1), and iteration is one pass over `base` plus the appended
 * keys.
 */
export class LayeredMap<K, V> implements ReadonlyMap<K, V> {
  readonly #base: ReadonlyMap<K, V>;
  /** Keys of `base` whose value was replaced in place. */
  readonly #patched: Map<K, V>;
  /** Keys of `base` that were deleted. */
  readonly #removed: Set<K>;
  /** Keys after `base`, in insertion order (new, or deleted and re-added). */
  readonly #appended: Map<K, V>;

  private constructor(
    base: ReadonlyMap<K, V>,
    patched: Map<K, V>,
    removed: Set<K>,
    appended: Map<K, V>,
  ) {
    this.#base = base;
    this.#patched = patched;
    this.#removed = removed;
    this.#appended = appended;
  }

  /** A layer over `base`. A layered base is not stacked on: its changes are
   * copied onto its own base, so a read never walks more than one layer. */
  static over<K, V>(base: ReadonlyMap<K, V>): LayeredMap<K, V> {
    if (base instanceof LayeredMap) {
      const layered = base as LayeredMap<K, V>;
      return new LayeredMap(
        layered.#base,
        new Map(layered.#patched),
        new Set(layered.#removed),
        new Map(layered.#appended),
      );
    }
    return new LayeredMap(base, new Map(), new Set(), new Map());
  }

  /** How many keys differ from the base: what `over` copies. */
  get changeCount(): number {
    return this.#patched.size + this.#removed.size + this.#appended.size;
  }

  get size(): number {
    return this.#base.size - this.#removed.size + this.#appended.size;
  }

  has(key: K): boolean {
    if (this.#appended.has(key)) return true;
    return !this.#removed.has(key) && this.#base.has(key);
  }

  get(key: K): V | undefined {
    if (this.#appended.has(key)) return this.#appended.get(key);
    if (this.#removed.has(key)) return undefined;
    if (this.#patched.has(key)) return this.#patched.get(key);
    return this.#base.get(key);
  }

  set(key: K, value: V): this {
    if (this.#appended.has(key)) this.#appended.set(key, value);
    else if (!this.#removed.has(key) && this.#base.has(key))
      this.#patched.set(key, value);
    else this.#appended.set(key, value);
    return this;
  }

  delete(key: K): boolean {
    if (this.#appended.delete(key)) return true;
    if (this.#removed.has(key) || !this.#base.has(key)) return false;
    this.#removed.add(key);
    this.#patched.delete(key);
    return true;
  }

  *entries(): MapIterator<[K, V]> {
    if (this.#removed.size === 0 && this.#patched.size === 0) {
      yield* this.#base.entries();
    } else {
      for (const [key, value] of this.#base) {
        if (this.#removed.has(key)) continue;
        yield [key, this.#patched.has(key) ? this.#patched.get(key)! : value];
      }
    }
    yield* this.#appended.entries();
  }

  *keys(): MapIterator<K> {
    for (const key of this.#base.keys()) {
      if (!this.#removed.has(key)) yield key;
    }
    yield* this.#appended.keys();
  }

  *values(): MapIterator<V> {
    if (this.#removed.size === 0 && this.#patched.size === 0) {
      yield* this.#base.values();
    } else {
      for (const [key, value] of this.#base) {
        if (this.#removed.has(key)) continue;
        yield this.#patched.has(key) ? this.#patched.get(key)! : value;
      }
    }
    yield* this.#appended.values();
  }

  forEach(
    callbackfn: (value: V, key: K, map: ReadonlyMap<K, V>) => void,
    thisArg?: unknown,
  ): void {
    for (const [key, value] of this.entries())
      callbackfn.call(thisArg, value, key, this);
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
}
