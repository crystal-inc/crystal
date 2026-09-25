export const CANONICAL_JSON_LIMITS = Object.freeze({
  maxDepth: 256,
  /**
   * The longest ORDINARY string a canonical value may carry — a node name, a
   * text run, an id. `@repo/engine` independently chose the same number for a
   * scene snapshot's fields, so it is the shared understanding of "a field",
   * and it stays the default for every caller that does not say otherwise.
   */
  maxStringLength: 16_384,
});

/**
 * A caller's own ceiling on the longest single string a value may carry.
 *
 * It exists because one string is sometimes not a field but the WHOLE VALUE: a
 * serialized document travels as one `string`, and asking a per-field cap
 * whether a document fits is a category error. Raising the ceiling is
 * therefore a statement about what is being hashed, made at the site that
 * knows — never a module-wide loosening for everyone else.
 *
 * It is a BUDGET, not an escape hatch: there is no way to say "unbounded".
 *
 * The unit is UTF-16 code units, the unit `String.length` reports — NOT bytes.
 * A caller deriving this from a byte budget is safe in one direction only:
 * every UTF-16 code unit costs at least one UTF-8 byte, so a code-unit ceiling
 * set at a byte budget can never admit a string that exceeds those bytes. The
 * reverse derivation is not sound and must not be written.
 */
export interface CanonicalJsonStringBudget {
  readonly maxStringLength: number;
}

function resolveStringBound(
  budget: CanonicalJsonStringBudget | undefined,
): number {
  if (budget === undefined) return CANONICAL_JSON_LIMITS.maxStringLength;
  const { maxStringLength } = budget;
  if (!Number.isSafeInteger(maxStringLength) || maxStringLength <= 0)
    throw new Error(
      'Canonical JSON string bound must be a positive safe integer',
    );
  return maxStringLength;
}

type JsonPrimitive = string | number | boolean | null;
const UTF8_ENCODER = new TextEncoder();

export type CanonicalJsonValue =
  | JsonPrimitive
  | readonly CanonicalJsonValue[]
  | { readonly [key: string]: CanonicalJsonValue };

export interface CloneCanonicalJsonOptions {
  readonly maxBytes?: number;
  readonly label?: string;
  readonly beforeArrayAllocation?: (shape: {
    readonly path: string;
    readonly length: number;
  }) => void;
  readonly beforeObjectAllocation?: (shape: {
    readonly path: string;
    readonly keyCount: number;
  }) => void;
}

/** Rejects values whose observable own-property shape cannot round-trip through JSON. */
export function assertCanonicalJsonValue(
  value: unknown,
  label = 'value',
  budget?: CanonicalJsonStringBudget,
): asserts value is CanonicalJsonValue {
  inspectCanonicalJsonValue(
    value,
    label,
    Number.POSITIVE_INFINITY,
    false,
    resolveStringBound(budget),
  );
}

function inspectCanonicalJsonValue(
  value: unknown,
  label: string,
  maxBytes: number,
  clone: boolean,
  maxStringLength: number,
  beforeArrayAllocation?: CloneCanonicalJsonOptions['beforeArrayAllocation'],
  beforeObjectAllocation?: CloneCanonicalJsonOptions['beforeObjectAllocation'],
): { readonly byteLength: number; readonly value: CanonicalJsonValue } {
  if (
    maxBytes !== Number.POSITIVE_INFINITY &&
    (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
  )
    throw new Error('Canonical JSON byte bound must be a non-negative integer');

  const stack = new WeakSet<object>();
  let byteLength = 0;

  const addBytes = (count: number): void => {
    byteLength += count;
    if (byteLength > maxBytes)
      throw new Error(
        `${label} canonical JSON byte bound exceeds limit ${maxBytes}`,
      );
  };

  const requireByteCapacity = (count: number): void => {
    if (byteLength + count > maxBytes)
      throw new Error(
        `${label} canonical JSON byte bound exceeds limit ${maxBytes}`,
      );
  };

  const addJsonString = (value: string): void => {
    addBytes(UTF8_ENCODER.encode(JSON.stringify(value)).length);
  };

  const visitDataDescriptor = (
    descriptor: PropertyDescriptor | undefined,
    path: string,
    depth: number,
  ): CanonicalJsonValue => {
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable)
      throw new Error(`${path} is not an enumerable JSON data property`);
    return visit(descriptor.value, path, depth);
  };

  const visit = (
    current: unknown,
    path: string,
    depth: number,
  ): CanonicalJsonValue => {
    if (depth > CANONICAL_JSON_LIMITS.maxDepth)
      throw new Error(`${path} exceeds maximum depth`);
    if (current === null) {
      addBytes(4);
      return null;
    }
    if (typeof current === 'boolean') {
      addBytes(current ? 4 : 5);
      return current;
    }
    if (typeof current === 'string') {
      if (current.length > maxStringLength)
        throw new Error(`${path} is too long`);
      addJsonString(current);
      return current;
    }
    if (typeof current === 'number') {
      if (!Number.isFinite(current))
        throw new Error(`${path} contains a non-finite number`);
      addBytes(JSON.stringify(current).length);
      return current;
    }
    if (typeof current !== 'object')
      throw new Error(`${path} is not JSON-compatible`);
    if (stack.has(current)) throw new Error(`${path} contains a cycle`);

    const prototype = Object.getPrototypeOf(current);
    if (Array.isArray(current)) {
      if (prototype !== Array.prototype)
        throw new Error(`${path} has a non-JSON prototype`);
      stack.add(current);
      addBytes(1);
      const lengthDescriptor = Object.getOwnPropertyDescriptor(
        current,
        'length',
      );
      if (
        !lengthDescriptor ||
        !('value' in lengthDescriptor) ||
        !Number.isSafeInteger(lengthDescriptor.value) ||
        lengthDescriptor.value < 0
      ) {
        throw new Error(`${path}.length is not a valid array data property`);
      }
      const length = lengthDescriptor.value as number;
      const minimumRemainingBytes = length === 0 ? 1 : length * 2;
      requireByteCapacity(minimumRemainingBytes);
      if (clone) beforeArrayAllocation?.({ path, length });
      const keys = Reflect.ownKeys(current);
      for (const key of keys) {
        if (key === 'length') continue;
        if (
          typeof key !== 'string' ||
          !/^(0|[1-9]\d*)$/.test(key) ||
          Number(key) >= length
        )
          throw new Error(`${path} has a non-JSON array property`);
      }
      if (keys.length !== length + 1)
        throw new Error(`${path} is a sparse array`);
      const output: CanonicalJsonValue[] | undefined = clone
        ? new Array(length)
        : undefined;
      for (let index = 0; index < length; index++) {
        if (index > 0) addBytes(1);
        const item = visitDataDescriptor(
          Object.getOwnPropertyDescriptor(current, String(index)),
          `${path}[${index}]`,
          depth + 1,
        );
        if (output) output[index] = item;
      }
      addBytes(1);
      stack.delete(current);
      return output ?? (current as CanonicalJsonValue);
    }

    if (prototype !== Object.prototype && prototype !== null)
      throw new Error(`${path} has a non-JSON prototype`);
    stack.add(current);
    addBytes(1);
    const keys = Reflect.ownKeys(current);
    if (clone) beforeObjectAllocation?.({ path, keyCount: keys.length });
    for (const [keyIndex, key] of keys.entries()) {
      if (typeof key !== 'string')
        throw new Error(`${path} has a symbol property`);
      if (keyIndex > 0) addBytes(1);
      addJsonString(key);
      addBytes(1);
    }
    const output: Record<string, CanonicalJsonValue> | undefined = clone
      ? {}
      : undefined;
    for (const key of keys as string[]) {
      const item = visitDataDescriptor(
        Object.getOwnPropertyDescriptor(current, key),
        `${path}.${key}`,
        depth + 1,
      );
      if (output) {
        Object.defineProperty(output, key, {
          value: item,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    }
    addBytes(1);
    stack.delete(current);
    return output ?? (current as CanonicalJsonValue);
  };

  const inspected = visit(value, label, 0);
  return { byteLength, value: inspected };
}

export function cloneCanonicalJson<T>(
  value: T,
  options: CloneCanonicalJsonOptions = {},
): T {
  const label = options.label ?? 'value';
  const maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
  return inspectCanonicalJsonValue(
    value,
    label,
    maxBytes,
    true,
    CANONICAL_JSON_LIMITS.maxStringLength,
    options.beforeArrayAllocation,
    options.beforeObjectAllocation,
  ).value as T;
}

export function canonicalJsonStringify(
  value: unknown,
  budget?: CanonicalJsonStringBudget,
): string {
  assertCanonicalJsonValue(value, 'value', budget);
  const stringify = (current: CanonicalJsonValue): string => {
    if (current === null || typeof current !== 'object')
      return JSON.stringify(current);
    if (Array.isArray(current)) return `[${current.map(stringify).join(',')}]`;
    const record = current as { readonly [key: string]: CanonicalJsonValue };
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stringify(record[key]!)}`)
      .join(',')}}`;
  };
  return stringify(value);
}

export function canonicalJsonByteLength(
  value: unknown,
  maxBytes = Number.POSITIVE_INFINITY,
  label = 'value',
): number {
  return inspectCanonicalJsonValue(
    value,
    label,
    maxBytes,
    false,
    CANONICAL_JSON_LIMITS.maxStringLength,
  ).byteLength;
}

export function hashCanonicalJsonValue(
  input: unknown,
  budget?: CanonicalJsonStringBudget,
): string {
  return `sha256:${sha256(canonicalJsonStringify(input, budget))}`;
}

/**
 * SHA-256 over UTF-8 text or raw bytes.
 *
 * The byte overload exists so binary content identities (a CRDT state
 * snapshot, an encoded resource) share the monorepo's one hashing primitive
 * instead of reaching for a digest that carries an unrelated compatibility
 * contract. Sync by design — Web Crypto's `subtle.digest` is async and cannot
 * back a synchronous content address.
 */
export function sha256(value: string | Uint8Array): string {
  const bytes =
    typeof value === 'string' ? UTF8_ENCODER.encode(value) : value;
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const data = new Uint8Array(paddedLength);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(
    paddedLength - 8,
    Math.floor(bitLength / 0x1_0000_0000),
    false,
  );
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);
  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < data.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 =
        rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (hh! + s1 + ch + k[i]! + w[i]!) >>> 0;
      const s0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22);
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d! + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a!) >>> 0;
    h[1] = (h[1]! + b!) >>> 0;
    h[2] = (h[2]! + c!) >>> 0;
    h[3] = (h[3]! + d!) >>> 0;
    h[4] = (h[4]! + e!) >>> 0;
    h[5] = (h[5]! + f!) >>> 0;
    h[6] = (h[6]! + g!) >>> 0;
    h[7] = (h[7]! + hh!) >>> 0;
  }
  return [...h].map((part) => part.toString(16).padStart(8, '0')).join('');
}

/** Compatibility name for call sites that explicitly hash binary content. */
export function sha256Bytes(bytes: Uint8Array): string {
  return sha256(bytes);
}
