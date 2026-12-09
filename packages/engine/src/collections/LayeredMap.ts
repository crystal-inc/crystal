/**
 * A map read as `base` plus a change layer, without copying `base`.
 *
 * `base` must not change while a layer reads it (a published snapshot). The
 * layer obeys native `Map` semantics exactly, including iteration order: a
 * replaced key keeps its place, a new or re-added key goes last. Costs are
 * proportional to the changes: building one is O(changes), `get` / `has` /
 * `size` are O(1). Iteration is native: over `base` itself while nothing
 * changed, otherwise over one flat copy built on the first full read and kept
 * until the next write, so a page walked several times per batch costs at
 * most the one copy a snapshot used to.
 */
export class LayeredMap<K, V> implements ReadonlyMap<K, V> {
  readonly #base: ReadonlyMap<K, V>;
  /** Keys of `base` whose value was replaced in place. */
  readonly #patched: Map<K, V>;
  /** Keys of `base` that were deleted. */
  readonly #removed: Set<K>;
  /** Keys after `base`, in insertion order (new, or deleted and re-added). */
  readonly #appended: Map<K, V>;
  /** The whole map, flattened on the first full read after a change; a write drops it. */
  #flat: Map<K, V> | null = null;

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
    if (this.#flat) return this.#flat.has(key);
    if (this.#appended.has(key)) return true;
    return !this.#removed.has(key) && this.#base.has(key);
  }

  get(key: K): V | undefined {
    if (this.#flat) return this.#flat.get(key);
    if (this.#appended.has(key)) return this.#appended.get(key);
    if (this.#removed.has(key)) return undefined;
    if (this.#patched.has(key)) return this.#patched.get(key);
    return this.#base.get(key);
  }

  set(key: K, value: V): this {
    this.#flat = null;
    if (this.#appended.has(key)) this.#appended.set(key, value);
    else if (!this.#removed.has(key) && this.#base.has(key))
      this.#patched.set(key, value);
    else this.#appended.set(key, value);
    return this;
  }

  delete(key: K): boolean {
    this.#flat = null;
    if (this.#appended.delete(key)) return true;
    if (this.#removed.has(key) || !this.#base.has(key)) return false;
    this.#removed.add(key);
    this.#patched.delete(key);
    return true;
  }

  /** The map to iterate natively: `base` while nothing changed, else the flat copy. */
  #native(): ReadonlyMap<K, V> {
    if (this.changeCount === 0) return this.#base;
    if (this.#flat) return this.#flat;
    const flat = new Map<K, V>();
    for (const [key, value] of this.#base) {
      if (this.#removed.has(key)) continue;
      flat.set(key, this.#patched.has(key) ? this.#patched.get(key)! : value);
    }
    for (const [key, value] of this.#appended) flat.set(key, value);
    this.#flat = flat;
    return flat;
  }

  entries(): MapIterator<[K, V]> {
    return this.#native().entries();
  }

  keys(): MapIterator<K> {
    return this.#native().keys();
  }

  values(): MapIterator<V> {
    return this.#native().values();
  }

  forEach(
    callbackfn: (value: V, key: K, map: ReadonlyMap<K, V>) => void,
    thisArg?: unknown,
  ): void {
    this.#native().forEach((value, key) =>
      callbackfn.call(thisArg, value, key, this),
    );
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
}
