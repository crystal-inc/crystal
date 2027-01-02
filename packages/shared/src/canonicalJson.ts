export const CANONICAL_JSON_LIMITS = Object.freeze({
  maxDepth: 256,
  /**
   * The longest ORDINARY string a canonical value may carry: a node name, a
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
 * knows, never a module-wide loosening for everyone else.
 *
 * It is a BUDGET, not an escape hatch: there is no way to say "unbounded".
 *
 * The unit is UTF-16 code units, the unit `String.length` reports: NOT bytes.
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

const TYPED_ARRAY_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayLength = Object.getOwnPropertyDescriptor(
  TYPED_ARRAY_PROTOTYPE,
  'length',
)!.get!;
const typedArrayBuffer = Object.getOwnPropertyDescriptor(
  TYPED_ARRAY_PROTOTYPE,
  'buffer',
)!.get!;
const typedArrayTag = Object.getOwnPropertyDescriptor(
  TYPED_ARRAY_PROTOTYPE,
  Symbol.toStringTag,
)!.get!;
const arrayBufferByteLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  'byteLength',
)!.get!;
const typedArraySet = Uint8Array.prototype.set;
const arrayJoin = Array.prototype.join;
const arrayFrom = Array.from;
const canonicalByteArrays = new WeakMap<
  object,
  { readonly byteLength: number; readonly binary?: Uint8Array; text?: string }
>();

/** Copy a bounded, non-shared byte view using its internal slots. */
export function copyBoundedBytes(
  input: Uint8Array,
  maxByteLength: number,
): Uint8Array {
  if (typedArrayTag.call(input) !== 'Uint8Array')
    throw new Error('Canonical bytes require a Uint8Array');
  if (!Number.isSafeInteger(maxByteLength) || maxByteLength < 0)
    throw new Error('Canonical byte bound must be a non-negative integer');
  // Intrinsics read internal slots, never subclass iterators, getters or species.
  const length: number = typedArrayLength.call(input);
  if (length > maxByteLength)
    throw new Error(`Canonical bytes exceed limit ${maxByteLength}`);
  arrayBufferByteLength.call(typedArrayBuffer.call(input)); // reject shared memory
  const owned = new Uint8Array(length);
  typedArraySet.call(owned, input);
  return owned;
}

/** Copies binary input into an immutable JSON value. Canonical traversals may share this owned leaf. */
export function createCanonicalByteArray(
  input: Uint8Array,
  maxByteLength: number,
): readonly number[] {
  const owned = copyBoundedBytes(input, maxByteLength);
  const length: number = typedArrayLength.call(owned);
  const shape: { length: number } = Object.create(null);
  shape.length = length;
  // Array.from uses CreateDataProperty, so inherited numeric setters cannot create holes.
  const bytes: number[] = arrayFrom(shape, (_, index) => owned[index]!);
  let byteLength = length === 0 ? 2 : length + 1;
  for (let index = 0; index < length; index++) {
    const byte = owned[index]!;
    byteLength += byte < 10 ? 1 : byte < 100 ? 2 : 3;
  }
  Object.freeze(bytes);
  canonicalByteArrays.set(bytes, { byteLength });
  return bytes;
}

/**
 * Build the same immutable leaf for a caller that can yield between groups of bytes.
 * WebKit seals indexed data properties one by one when freezing a dense array.
 * Define them already immutable, and only publish the leaf once it is sealed.
 */
export function* buildCanonicalByteArray(
  input: Uint8Array,
  maxByteLength: number,
): Generator<void, readonly number[], void> {
  const owned = copyBoundedBytes(input, maxByteLength);
  const length: number = typedArrayLength.call(owned);
  const bytes: number[] = [];
  const descriptor = {
    value: 0,
    writable: false,
    configurable: false,
    enumerable: true,
  };
  let text = '[';
  let byteLength = 1;
  for (let start = 0; start < length; start += 1024) {
    let chunk = '';
    const end = Math.min(start + 1024, length);
    for (let index = start; index < end; index++) {
      const byte = owned[index]!;
      descriptor.value = byte;
      Object.defineProperty(bytes, index, descriptor);
      chunk += index === 0 ? String(byte) : `,${byte}`;
    }
    text += chunk;
    byteLength += chunk.length;
    if (end < length) yield;
  }
  Object.defineProperty(bytes, 'length', { writable: false });
  Object.preventExtensions(bytes);
  canonicalByteArrays.set(bytes, {
    byteLength: byteLength + 1,
    binary: owned,
    text: `${text}]`,
  });
  return bytes;
}

/** Copy without walking the indexed JSON properties when the codec still owns the binary. */
export function copyCanonicalBytes(bytes: readonly number[]): Uint8Array {
  return new Uint8Array(canonicalByteArrays.get(bytes)?.binary ?? bytes);
}

/** Only values minted by the codec carry this proof, never arbitrary frozen arrays. */
export function isCanonicalByteArray(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    canonicalByteArrays.has(value)
  );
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
    INSPECT_ONLY,
    false,
    resolveStringBound(budget),
  );
}

/**
 * What one inspection traversal produces besides its verdict. There is ONE
 * traversal for all three, so the rules a value is checked against cannot
 * drift between "is it canonical", "copy it" and "print it":
 *
 * - `INSPECT_ONLY` returns the value itself;
 * - `CLONE` copies captured descriptors, sharing only codec-owned immutable byte leaves;
 * - `TEXT` returns the canonical JSON text, built from the same captured
 *   descriptors in the same pass, so stringifying no longer walks the value a
 *   second time, and never reads a property through ordinary Get.
 */
const INSPECT_ONLY = 0;
const CLONE = 1;
const TEXT = 2;
type InspectionOutput = typeof INSPECT_ONLY | typeof CLONE | typeof TEXT;

const ARRAY_INDEX_KEY = /^(0|[1-9]\d*)$/;

/**
 * The UTF-8 length of `text`, exactly as `TextEncoder` would encode it (a lone
 * surrogate becomes U+FFFD (3 bytes)) without allocating the encoding.
 */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  const length = text.length;
  for (let index = 0; index < length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * The key list an ordinary dense array reports: `'0'…'length - 1'` in order,
 * then `'length'`. A list in this shape passes the general per-key check below
 * by construction, so recognising it is only a shortcut; any other list,
 * a proxy's reordering included, still takes the general check.
 */
function isDenseIndexKeyList(
  keys: readonly (string | symbol)[],
  length: number,
): boolean {
  if (keys.length !== length + 1 || keys[length] !== 'length') return false;
  for (let index = 0; index < length; index++)
    if (keys[index] !== String(index)) return false;
  return true;
}

function compareKeysByCodeUnit(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function inspectCanonicalJsonValue(
  value: unknown,
  label: string,
  maxBytes: number,
  output: InspectionOutput,
  /**
   * Whether the caller reads `byteLength`. A finite `maxBytes` always counts,
   * because the bound has to be enforced; with neither, counting is skipped.
   * It can never throw and nobody reads it.
   */
  needsByteLength: boolean,
  maxStringLength: number,
  beforeArrayAllocation?: CloneCanonicalJsonOptions['beforeArrayAllocation'],
  beforeObjectAllocation?: CloneCanonicalJsonOptions['beforeObjectAllocation'],
): { readonly byteLength: number; readonly value: unknown } {
  if (
    maxBytes !== Number.POSITIVE_INFINITY &&
    (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
  )
    throw new Error('Canonical JSON byte bound must be a non-negative integer');

  const countBytes = needsByteLength || maxBytes !== Number.POSITIVE_INFINITY;
  const clone = output === CLONE;
  const text = output === TEXT;
  // The objects on the current descent path. A depth-bounded array, not a
  // WeakSet: cycle detection only needs the ancestors, and there are at most
  // `maxDepth` of them.
  const stack: object[] = [];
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

  // The path to the value being visited, kept as raw segments (an index for
  // an array item, a key for a member) and only spelled out when an error or
  // an allocation hook needs it, so a value that passes builds no path text.
  const segments: (string | number)[] = [];
  const pathAt = (): string => {
    let path = label;
    for (const segment of segments)
      path += typeof segment === 'number' ? `[${segment}]` : `.${segment}`;
    return path;
  };

  const visitDataDescriptor = (
    descriptor: PropertyDescriptor | undefined,
    depth: number,
  ): unknown => {
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable)
      throw new Error(`${pathAt()} is not an enumerable JSON data property`);
    return visit(descriptor.value, depth);
  };

  const visit = (current: unknown, depth: number): unknown => {
    if (depth > CANONICAL_JSON_LIMITS.maxDepth)
      throw new Error(`${pathAt()} exceeds maximum depth`);
    if (current === null) {
      if (countBytes) addBytes(4);
      return text ? 'null' : null;
    }
    if (typeof current === 'boolean') {
      if (countBytes) addBytes(current ? 4 : 5);
      return text ? (current ? 'true' : 'false') : current;
    }
    if (typeof current === 'string') {
      if (current.length > maxStringLength)
        throw new Error(`${pathAt()} is too long`);
      if (!countBytes && !text) return current;
      const json = JSON.stringify(current);
      if (countBytes) addBytes(utf8ByteLength(json));
      return text ? json : current;
    }
    if (typeof current === 'number') {
      if (!Number.isFinite(current))
        throw new Error(`${pathAt()} contains a non-finite number`);
      if (!countBytes && !text) return current;
      const json = JSON.stringify(current);
      if (countBytes) addBytes(json.length);
      return text ? json : current;
    }
    if (typeof current !== 'object')
      throw new Error(`${pathAt()} is not JSON-compatible`);
    const binary = canonicalByteArrays.get(current);
    if (binary) {
      const bytes = current as readonly number[];
      if (countBytes) {
        addBytes(1);
        requireByteCapacity(bytes.length === 0 ? 1 : bytes.length * 2);
      }
      if (clone)
        beforeArrayAllocation?.({ path: pathAt(), length: bytes.length });
      if (bytes.length > 0 && depth === CANONICAL_JSON_LIMITS.maxDepth)
        throw new Error(`${pathAt()} exceeds maximum depth`);
      if (countBytes) addBytes(binary.byteLength - 1);
      if (text) return (binary.text ??= `[${arrayJoin.call(bytes, ',')}]`);
      return bytes;
    }
    if (stack.includes(current))
      throw new Error(`${pathAt()} contains a cycle`);

    const prototype = Object.getPrototypeOf(current);
    if (Array.isArray(current)) {
      if (prototype !== Array.prototype)
        throw new Error(`${pathAt()} has a non-JSON prototype`);
      stack.push(current);
      if (countBytes) addBytes(1);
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
        throw new Error(
          `${pathAt()}.length is not a valid array data property`,
        );
      }
      const length = lengthDescriptor.value as number;
      if (countBytes) requireByteCapacity(length === 0 ? 1 : length * 2);
      if (clone) beforeArrayAllocation?.({ path: pathAt(), length });
      const keys = Reflect.ownKeys(current);
      if (!isDenseIndexKeyList(keys, length)) {
        for (const key of keys) {
          if (key === 'length') continue;
          if (
            typeof key !== 'string' ||
            !ARRAY_INDEX_KEY.test(key) ||
            Number(key) >= length
          )
            throw new Error(`${pathAt()} has a non-JSON array property`);
        }
        if (keys.length !== length + 1)
          throw new Error(`${pathAt()} is a sparse array`);
      }
      const copy: unknown[] | undefined = clone ? new Array(length) : undefined;
      let json = '[';
      for (let index = 0; index < length; index++) {
        if (index > 0 && countBytes) addBytes(1);
        segments.push(index);
        const item = visitDataDescriptor(
          Object.getOwnPropertyDescriptor(current, index),
          depth + 1,
        );
        segments.pop();
        if (copy) copy[index] = item;
        else if (text) json += index > 0 ? `,${item as string}` : item;
      }
      if (countBytes) addBytes(1);
      stack.pop();
      return copy ?? (text ? `${json}]` : current);
    }

    if (prototype !== Object.prototype && prototype !== null)
      throw new Error(`${pathAt()} has a non-JSON prototype`);
    stack.push(current);
    if (countBytes) addBytes(1);
    const keys = Reflect.ownKeys(current);
    if (clone)
      beforeObjectAllocation?.({ path: pathAt(), keyCount: keys.length });
    for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
      const key = keys[keyIndex];
      if (typeof key !== 'string')
        throw new Error(`${pathAt()} has a symbol property`);
      if (countBytes) {
        if (keyIndex > 0) addBytes(1);
        addBytes(utf8ByteLength(JSON.stringify(key)));
        addBytes(1);
      }
    }
    const copy: Record<string, unknown> | undefined = clone ? {} : undefined;
    const members: string[] | undefined = text
      ? new Array(keys.length)
      : undefined;
    for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
      const key = keys[keyIndex] as string;
      segments.push(key);
      const item = visitDataDescriptor(
        Object.getOwnPropertyDescriptor(current, key),
        depth + 1,
      );
      segments.pop();
      if (copy) {
        // `__proto__` is the one name an assignment would not store as a member.
        if (key === '__proto__')
          Object.defineProperty(copy, key, {
            value: item,
            enumerable: true,
            configurable: true,
            writable: true,
          });
        else copy[key] = item;
      } else if (members) members[keyIndex] = item as string;
    }
    if (countBytes) addBytes(1);
    stack.pop();
    if (copy) return copy;
    if (!members) return current;
    // Members print in UTF-16 code-unit key order, the order `Array#sort`
    // gives strings, whatever order the object was built in.
    let order = keys as string[];
    if (keys.length > 1) {
      const byKey = new Map<string, string>();
      for (let keyIndex = 0; keyIndex < keys.length; keyIndex++)
        byKey.set(keys[keyIndex] as string, members[keyIndex]!);
      order = (keys as string[]).slice().sort(compareKeysByCodeUnit);
      for (let index = 0; index < order.length; index++)
        members[index] = byKey.get(order[index]!)!;
    }
    let json = '{';
    for (let index = 0; index < order.length; index++) {
      if (index > 0) json += ',';
      json += `${JSON.stringify(order[index])}:${members[index]}`;
    }
    return `${json}}`;
  };

  const inspected = visit(value, 0);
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
    CLONE,
    false,
    CANONICAL_JSON_LIMITS.maxStringLength,
    options.beforeArrayAllocation,
    options.beforeObjectAllocation,
  ).value as T;
}

/**
 * Deterministic, key-sorted JSON. Validates and prints in ONE traversal: the
 * value is checked by exactly the rules `assertCanonicalJsonValue` applies, and
 * a value it rejects throws the same error, before any text is returned.
 */
export function canonicalJsonStringify(
  value: unknown,
  budget?: CanonicalJsonStringBudget,
): string {
  return inspectCanonicalJsonValue(
    value,
    'value',
    Number.POSITIVE_INFINITY,
    TEXT,
    false,
    resolveStringBound(budget),
  ).value as string;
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
    INSPECT_ONLY,
    true,
    CANONICAL_JSON_LIMITS.maxStringLength,
  ).byteLength;
}

export function hashCanonicalJsonValue(
  input: unknown,
  budget?: CanonicalJsonStringBudget,
): string {
  return `sha256:${sha256(canonicalJsonStringify(input, budget))}`;
}

/** SHA-256 round constants (FIPS 180-4 §4.2.2). */
const SHA256_K = new Int32Array([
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

/**
 * Working memory reused by every digest. `sha256` is synchronous and calls no
 * foreign code, so one call can never observe another's use of it. These are
 * scratch, not a cache: nothing read from them outlives the call that wrote
 * it, and the text scratch is only REUSED up to {@link SHA256_SCRATCH_RETAIN}
 * bytes; a larger input gets a buffer of its own, released with the call.
 */
const SHA256_STATE = new Int32Array(8);
const SHA256_SCHEDULE = new Int32Array(64);
const SHA256_TAIL = new Uint8Array(128);
const SHA256_SCRATCH_RETAIN = 64 * 1024;
let sha256TextScratch = new Uint8Array(1024);
const SHA256_TEXT: number[] = new Array<number>(64).fill(0);
const HEX_CODE: readonly number[] = Array.from('0123456789abcdef', (digit) =>
  digit.charCodeAt(0),
);

/** Compress every whole 64-byte block of `bytes[offset, end)` into the state. */
function sha256Blocks(bytes: Uint8Array, offset: number, end: number): void {
  const w = SHA256_SCHEDULE;
  const k = SHA256_K;
  const state = SHA256_STATE;
  let h0 = state[0]!;
  let h1 = state[1]!;
  let h2 = state[2]!;
  let h3 = state[3]!;
  let h4 = state[4]!;
  let h5 = state[5]!;
  let h6 = state[6]!;
  let h7 = state[7]!;
  for (let block = offset; block + 64 <= end; block += 64) {
    for (let i = 0, p = block; i < 16; i++, p += 4) {
      w[i] =
        (bytes[p]! << 24) |
        (bytes[p + 1]! << 16) |
        (bytes[p + 2]! << 8) |
        bytes[p + 3]!;
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!;
      const y = w[i - 2]!;
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 =
        ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 =
        ((e >>> 6) | (e << 26)) ^
        ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + k[i]! + w[i]!) | 0;
      const s0 =
        ((a >>> 2) | (a << 30)) ^
        ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + h) | 0;
  }
  state[0] = h0;
  state[1] = h1;
  state[2] = h2;
  state[3] = h3;
  state[4] = h4;
  state[5] = h5;
  state[6] = h6;
  state[7] = h7;
}

/** SHA-256 of `bytes[0, length)`, as 64 lower-case hex. */
function sha256Digest(bytes: Uint8Array, length: number): string {
  const state = SHA256_STATE;
  state[0] = 0x6a09e667;
  state[1] = 0xbb67ae85;
  state[2] = 0x3c6ef372;
  state[3] = 0xa54ff53a;
  state[4] = 0x510e527f;
  state[5] = 0x9b05688c;
  state[6] = 0x1f83d9ab;
  state[7] = 0x5be0cd19;
  const whole = length - (length % 64);
  sha256Blocks(bytes, 0, whole);

  // Padding (FIPS 180-4 §5.1.1): 0x80, zeros, then the bit length as a 64-bit
  // big-endian integer, in one block, or two when the remainder leaves no
  // room for the length.
  const tail = SHA256_TAIL;
  const remainder = length - whole;
  tail.fill(0);
  for (let index = 0; index < remainder; index++)
    tail[index] = bytes[whole + index]!;
  tail[remainder] = 0x80;
  const tailLength = remainder < 56 ? 64 : 128;
  const bitLength = length * 8;
  const high = Math.floor(bitLength / 0x1_0000_0000);
  const low = bitLength >>> 0;
  tail[tailLength - 8] = high >>> 24;
  tail[tailLength - 7] = high >>> 16;
  tail[tailLength - 6] = high >>> 8;
  tail[tailLength - 5] = high;
  tail[tailLength - 4] = low >>> 24;
  tail[tailLength - 3] = low >>> 16;
  tail[tailLength - 2] = low >>> 8;
  tail[tailLength - 1] = low;
  sha256Blocks(tail, 0, tailLength);

  // Made at once: a text grown piece by piece keeps every piece for as long as
  // it is held, and digests are held by the thousand.
  const codes = SHA256_TEXT;
  for (let at = 0; at < 64; at++)
    codes[at] = HEX_CODE[(state[at >>> 3]! >>> (28 - 4 * (at & 7))) & 0xf]!;
  return String.fromCharCode(...codes);
}

/**
 * SHA-256 over UTF-8 text or raw bytes.
 *
 * The byte overload exists so binary content identities (a CRDT state
 * snapshot, an encoded resource) share the monorepo's one hashing primitive
 * instead of reaching for a digest that carries an unrelated compatibility
 * contract. Sync by design: Web Crypto's `subtle.digest` is async and cannot
 * back a synchronous content address.
 *
 * Text is encoded straight into reused scratch rather than a fresh array, and
 * bytes are compressed in place; only the final one or two padded blocks are
 * copied. The digest is the standard one: pinned by vectors and a corpus
 * compared against `node:crypto`.
 */
export function sha256(value: string | Uint8Array): string {
  if (typeof value !== 'string') return sha256Digest(value, value.length);
  // UTF-8 never needs more than 3 bytes per UTF-16 code unit.
  const capacity = value.length * 3;
  let scratch = sha256TextScratch;
  if (scratch.length < capacity) {
    scratch = new Uint8Array(capacity);
    if (capacity <= SHA256_SCRATCH_RETAIN) sha256TextScratch = scratch;
  }
  const { written } = UTF8_ENCODER.encodeInto(value, scratch);
  return sha256Digest(scratch, written);
}

/** Compatibility name for call sites that explicitly hash binary content. */
export function sha256Bytes(bytes: Uint8Array): string {
  return sha256(bytes);
}
