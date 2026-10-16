const get = Map.prototype.get;
const has = Map.prototype.has;
const entries = Map.prototype.entries;
const keys = Map.prototype.keys;
const values = Map.prototype.values;
const forEach = Map.prototype.forEach;
const size = Object.getOwnPropertyDescriptor(Map.prototype, 'size')!.get!;
const apply = Reflect.apply;
// A fixed empty receiver delegates IsCallable validation to the native method
// without reading callback properties or invoking it. No cached scene data.
const empty = new Map<never, never>();

/** A read interface over an owner-held map. Unlike Object.freeze(Map), it
 * exposes no mutators, including through the receiver passed to forEach. */
export class ReadonlyMapView<Key, Value> implements ReadonlyMap<Key, Value> {
  readonly #map: Map<Key, Value>;

  constructor(map: Map<Key, Value>) {
    this.#map = map;
    Object.freeze(this);
  }

  get size(): number {
    return apply(size, this.#map, []);
  }
  get(key: Key): Value | undefined {
    return apply(get, this.#map, [key]);
  }
  has(key: Key): boolean {
    return apply(has, this.#map, [key]);
  }
  entries(): MapIterator<[Key, Value]> {
    return apply(entries, this.#map, []);
  }
  keys(): MapIterator<Key> {
    return apply(keys, this.#map, []);
  }
  values(): MapIterator<Value> {
    return apply(values, this.#map, []);
  }
  [Symbol.iterator](): MapIterator<[Key, Value]> {
    return this.entries();
  }
  forEach(
    callback: (value: Value, key: Key, map: ReadonlyMap<Key, Value>) => void,
    thisArg?: unknown,
  ): void {
    apply(forEach, empty, [callback]);
    apply(forEach, this.#map, [
      (value: Value, key: Key) => apply(callback, thisArg, [value, key, this]),
    ]);
  }
}
