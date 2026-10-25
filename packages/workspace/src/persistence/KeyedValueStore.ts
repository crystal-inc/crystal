/** Plain values next to the document. Callback functions stay in this process. */
export interface KeyedValueStore {
  get<T>(key: string): Promise<T | undefined>;
  getMany<T>(keys: readonly string[]): Promise<(T | undefined)[]>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  getOrCreate<T>(key: string, create: () => T): Promise<T>;
  /** A CAS conflict may rerun this synchronous callback. It must be pure. */
  update<T, Result>(
    key: string,
    update: (current: T | undefined) => {
      value: T | undefined;
      result: Result;
    },
  ): Promise<Result>;
}
export interface VersionedKeyedValueStore {
  getMany(
    keys: readonly string[],
  ): Promise<
    readonly { version: string | null; value: Uint8Array | undefined }[]
  >;
  compareExchange(
    key: string,
    expectedVersion: string | null,
    value: Uint8Array | undefined,
  ): Promise<{ applied: boolean; version: string | null }>;
}
export function encodeKeyedValue(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    const result = new Uint8Array(value.byteLength + 1);
    result[0] = 1;
    result.set(value, 1);
    return result;
  }
  const seen = new WeakSet<object>();
  function serialize(item: unknown): string {
    if (item === null) return 'null';
    if (typeof item === 'string' || typeof item === 'boolean')
      return JSON.stringify(item);
    if (typeof item === 'number' && Number.isFinite(item))
      return Object.is(item, -0) ? '-0' : JSON.stringify(item);
    if (typeof item !== 'object' || item === null || seen.has(item))
      throw new TypeError('Expected JSON or Uint8Array');
    seen.add(item);
    let text: string;
    if (Array.isArray(item))
      text =
        '[' + Array.from(item, (child) => serialize(child)).join(',') + ']';
    else {
      if (
        (Object.getPrototypeOf(item) !== Object.prototype &&
          Object.getPrototypeOf(item) !== null) ||
        Object.getOwnPropertySymbols(item).length
      )
        throw new TypeError('Expected JSON');
      text =
        '{' +
        Object.entries(item)
          .map(([key, value]) => JSON.stringify(key) + ':' + serialize(value))
          .join(',') +
        '}';
    }
    seen.delete(item);
    return text;
  }
  const bytes = new TextEncoder().encode(serialize(value));
  const result = new Uint8Array(bytes.length + 1);
  result.set(bytes, 1);
  return result;
}
function decodeValue<T>(bytes: Uint8Array | undefined): T | undefined {
  if (bytes === undefined) return undefined;
  if (bytes[0] === 1) return bytes.slice(1) as T;
  if (bytes[0] !== 0) throw new Error('Invalid stored value');
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(1)),
  ) as T;
}
export function createVersionedKeyedValueStore(
  adapter: VersionedKeyedValueStore,
): KeyedValueStore {
  const store: KeyedValueStore = {
    async get<T>(key: string) {
      return (await store.getMany<T>([key]))[0];
    },
    async getMany<T>(keys: readonly string[]) {
      const entries = await adapter.getMany(keys);
      if (entries.length !== keys.length)
        throw new Error('Invalid value snapshot');
      return entries.map((entry) => decodeValue<T>(entry.value));
    },
    async put(key, value) {
      await store.update(key, () => ({ value, result: undefined }));
    },
    async delete(key) {
      await store.update(key, () => ({ value: undefined, result: undefined }));
    },
    async getOrCreate<T>(key: string, create: () => T) {
      return store.update<T, T>(key, (current) => {
        const value = current ?? create();
        return { value, result: value };
      });
    },
    async update<T, Result>(
      key: string,
      update: (current: T | undefined) => {
        value: T | undefined;
        result: Result;
      },
    ) {
      for (let attempt = 0; attempt < 64; attempt++) {
        const [entry] = await adapter.getMany([key]);
        if (!entry) throw new Error('Invalid value snapshot');
        const next = update(decodeValue<T>(entry.value));
        const value =
          next.value === undefined ? undefined : encodeKeyedValue(next.value);
        const result = await adapter.compareExchange(key, entry.version, value);
        if (result.applied) return next.result;
      }
      throw new Error('Local value is busy; retry the operation');
    },
  };
  return store;
}
