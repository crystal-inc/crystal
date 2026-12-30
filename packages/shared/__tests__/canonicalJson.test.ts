import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  buildCanonicalByteArray,
  createCanonicalByteArray,
  canonicalJsonByteLength,
  canonicalJsonStringify,
  cloneCanonicalJson,
  copyCanonicalBytes,
  sha256,
  sha256Bytes,
} from '../src/canonicalJson';

describe('cloneCanonicalJson', () => {
  it('clones one captured descriptor view without invoking ordinary Get', () => {
    const get = vi.fn(() => 'shifted');
    const source = new Proxy({ value: 'captured' }, { get });

    const clone = cloneCanonicalJson(source);

    expect(clone).toEqual({ value: 'captured' });
    expect(get).not.toHaveBeenCalled();
  });

  it('keeps a member named __proto__ a member, in its place', () => {
    const source = JSON.parse('{"a":1,"__proto__":{"polluted":true},"b":2}');
    const clone = cloneCanonicalJson(source);
    expect(JSON.stringify(clone)).toBe(JSON.stringify(source));
    expect(Object.getPrototypeOf(clone)).toBe(Object.prototype);
  });

  it('rejects accessors and reflection traps without invoking a getter', () => {
    const getter = vi.fn(() => 'hidden');
    const accessor = {};
    Object.defineProperty(accessor, 'value', { enumerable: true, get: getter });
    expect(() => cloneCanonicalJson(accessor)).toThrow(/data property/i);
    expect(getter).not.toHaveBeenCalled();

    const trapped = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('reflection trap');
        },
      },
    );
    expect(() => cloneCanonicalJson(trapped)).toThrow('reflection trap');
  });

  it('enforces its byte bound during the clone traversal', () => {
    expect(() =>
      cloneCanonicalJson(
        { payload: 'x'.repeat(64) },
        { label: 'bounded clone', maxBytes: 16 },
      ),
    ).toThrow(/byte bound/i);
  });

  it('runs the captured array-shape guard before allocating the clone array', () => {
    const source = [1, 2, 3];
    const NativeArray = globalThis.Array;
    const matchingAllocations = vi.fn();
    const InstrumentedArray = new Proxy(NativeArray, {
      construct: (target, argumentsList, newTarget) => {
        if (argumentsList.length === 1 && argumentsList[0] === source.length) {
          matchingAllocations();
        }
        return Reflect.construct(target, argumentsList, newTarget);
      },
    });
    const guardError = new Error('array guard');
    const beforeArrayAllocation = vi.fn(() => {
      throw guardError;
    });
    vi.stubGlobal('Array', InstrumentedArray);
    try {
      expect(() =>
        cloneCanonicalJson(source, {
          label: 'guarded',
          beforeArrayAllocation,
        }),
      ).toThrow(guardError);
      expect(beforeArrayAllocation).toHaveBeenCalledWith({
        path: 'guarded',
        length: 3,
      });
      expect(matchingAllocations).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('Array', NativeArray);
    }
  });

  it('runs the captured object-key guard before reading or copying properties', () => {
    const descriptorReads = vi.fn(() => {
      throw new Error('property descriptor must not be read');
    });
    const source = new Proxy(
      {},
      {
        ownKeys: () => ['first', Symbol('hostile')],
        getOwnPropertyDescriptor: descriptorReads,
      },
    );
    const guardError = new Error('object guard');
    const beforeObjectAllocation = vi.fn(() => {
      throw guardError;
    });

    expect(() =>
      cloneCanonicalJson(source, {
        label: 'guarded object',
        beforeObjectAllocation,
      }),
    ).toThrow(guardError);
    expect(beforeObjectAllocation).toHaveBeenCalledWith({
      path: 'guarded object',
      keyCount: 2,
    });
    expect(descriptorReads).not.toHaveBeenCalled();
  });
});

describe('sha256Bytes', () => {
  it('digests non-UTF-8 bytes without corrupting them', () => {
    // 0xFF is not valid UTF-8. Round-tripping through a string would replace it
    // with U+FFFD and silently hash a different payload.
    const payload = new Uint8Array([0xff, 0x00, 0xfe]);
    const reference = createHash('sha256').update(payload).digest('hex');
    expect(sha256Bytes(payload)).toBe(reference);
  });

  it('matches the FIPS 180-2 vectors', () => {
    expect(sha256('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(
      sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    ).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(
      sha256(
        'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
      ),
    ).toBe('cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1');
    expect(sha256('a'.repeat(1_000_000))).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    );
  });

  it('pads every message length across the block boundaries correctly', () => {
    // 55 and 56 bytes straddle the one-block / two-block padding split; 64 and
    // 119 / 120 repeat it one block later.
    for (let length = 0; length <= 192; length++) {
      const bytes = Uint8Array.from(
        { length },
        (_, i) => (i * 131 + length) & 0xff,
      );
      expect(sha256(bytes)).toBe(
        createHash('sha256').update(bytes).digest('hex'),
      );
    }
  });

  it('hashes UTF-8 text as TextEncoder encodes it, lone surrogates included', () => {
    for (const text of [
      'é',
      '\u{1F600}',
      'x\ud800y',
      '\udc00',
      'ж'.repeat(5000),
    ]) {
      expect(sha256(text)).toBe(
        createHash('sha256')
          .update(new TextEncoder().encode(text))
          .digest('hex'),
      );
    }
  });

  it('is not disturbed by a large digest before a small one', () => {
    const large = 'é'.repeat(200_000);
    expect(sha256(large)).toBe(
      createHash('sha256')
        .update(new TextEncoder().encode(large))
        .digest('hex'),
    );
    expect(sha256('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('canonicalJsonStringify', () => {
  it('prints from the captured descriptors without invoking ordinary Get', () => {
    const get = vi.fn(() => 'shifted');
    const source = new Proxy({ value: 'captured' }, { get });

    expect(canonicalJsonStringify(source)).toBe('{"value":"captured"}');
    expect(get).not.toHaveBeenCalled();
  });

  it('orders members by UTF-16 code unit, whatever order they were added in', () => {
    const value = {
      b: 1,
      a: { z: [true, null], y: 'é' },
      '\u{1F600}': 0,
      ｚ: 2,
      B: 3,
    };
    const sortedKeys = Object.keys(value).sort();

    expect(canonicalJsonStringify(value)).toBe(
      `{${sortedKeys
        .map((key) =>
          key === 'a'
            ? '"a":{"y":"é","z":[true,null]}'
            : `${JSON.stringify(key)}:${JSON.stringify(value[key as keyof typeof value])}`,
        )
        .join(',')}}`,
    );
  });

  it('rejects before printing, naming the offending path', () => {
    expect(() =>
      canonicalJsonStringify({ ok: [1, { bad: Number.NaN }] }),
    ).toThrow('value.ok[1].bad contains a non-finite number');
    const sparse = [1, 2, 3];
    delete sparse[1];
    expect(() => canonicalJsonStringify({ list: sparse })).toThrow(
      'value.list is a sparse array',
    );
  });
});

describe('canonicalJsonByteLength', () => {
  it('counts a lone surrogate as the three bytes of its replacement', () => {
    // JSON.stringify escapes a lone surrogate, so its text is ASCII.
    expect(canonicalJsonByteLength('\ud800')).toBe(
      new TextEncoder().encode(JSON.stringify('\ud800')).length,
    );
    expect(canonicalJsonByteLength({ ['\ud800é']: '\u{1F600}' })).toBe(
      new TextEncoder().encode(
        canonicalJsonStringify({ ['\ud800é']: '\u{1F600}' }),
      ).length,
    );
  });
});

describe('createCanonicalByteArray', () => {
  it('builds the same immutable and independently owned bytes across yields', () => {
    const source = Uint8Array.from({ length: 2050 }, (_, index) => index % 256);
    const expected = createCanonicalByteArray(source, source.length);
    const builder = buildCanonicalByteArray(source, source.length);
    let step = builder.next();
    expect(step.done).toBe(false);
    source.fill(0);
    while (!step.done) step = builder.next();

    const sliced = step.value;
    expect(Object.isFrozen(sliced)).toBe(true);
    expect(canonicalJsonStringify(sliced)).toBe(
      canonicalJsonStringify(expected),
    );
    expect(canonicalJsonByteLength(sliced)).toBe(
      canonicalJsonByteLength(expected),
    );
    expect(cloneCanonicalJson(sliced)).toBe(sliced);
    const copied = copyCanonicalBytes(sliced);
    expect(copied).toEqual(Uint8Array.from(expected));
    copied.fill(0);
    expect(sliced[255]).toBe(255);
  });

  it('owns bytes once and reuses only its immutable array during canonical cloning', () => {
    const source = new Uint8Array([0, 9, 100, 255]);
    const bytes = createCanonicalByteArray(source, 4);
    source.fill(42);
    expect(bytes).toEqual([0, 9, 100, 255]);
    expect(Object.isFrozen(bytes)).toBe(true);
    const clone = cloneCanonicalJson({ bytes });
    expect(clone.bytes).toBe(bytes);
    expect(canonicalJsonStringify(clone)).toBe('{"bytes":[0,9,100,255]}');
    expect(canonicalJsonByteLength(clone)).toBe(23);
    expect(cloneCanonicalJson([0, 9])).not.toBe(bytes);
  });

  it('retains canonical byte/depth bounds and allocation guards', () => {
    const bytes = createCanonicalByteArray(new Uint8Array([255, 0]), 2);
    const guard = vi.fn();
    expect(() =>
      cloneCanonicalJson(
        { bytes },
        { maxBytes: 16, beforeArrayAllocation: guard },
      ),
    ).toThrow(/byte bound/);
    expect(guard).toHaveBeenCalledWith({ path: 'value.bytes', length: 2 });
    expect(canonicalJsonByteLength(bytes)).toBe(7);
    guard.mockClear();
    expect(() =>
      cloneCanonicalJson(bytes, { maxBytes: 0, beforeArrayAllocation: guard }),
    ).toThrow(/byte bound/);
    expect(guard).not.toHaveBeenCalled();
    const sentinel = new Error('caller guard');
    expect(() =>
      cloneCanonicalJson(bytes, {
        beforeArrayAllocation: () => {
          throw sentinel;
        },
      }),
    ).toThrow(sentinel);
    let nested: unknown = bytes;
    for (let i = 0; i < 256; i++) nested = { nested };
    expect(() => canonicalJsonStringify(nested)).toThrow(/maximum depth/);
  });

  it('ignores typed-array subclass hooks and inherited array toJSON', () => {
    const hook = vi.fn(() => {
      throw new Error('user hook');
    });
    class HostileBytes extends Uint8Array {
      override get length(): number {
        return hook();
      }
      override [Symbol.iterator](): ArrayIterator<number> {
        return hook();
      }
      static get [Symbol.species](): Uint8ArrayConstructor {
        return hook();
      }
    }
    const bytes = createCanonicalByteArray(new HostileBytes([1, 2, 255]), 3);
    Object.defineProperty(Array.prototype, 'toJSON', {
      configurable: true,
      value: hook,
    });
    try {
      expect(canonicalJsonStringify(bytes)).toBe('[1,2,255]');
      expect(cloneCanonicalJson(bytes)).toBe(bytes);
    } finally {
      Reflect.deleteProperty(Array.prototype, 'toJSON');
    }
    expect(hook).not.toHaveBeenCalled();
    expect(() => createCanonicalByteArray(new Uint8Array(4), 3)).toThrow(
      /limit/,
    );
    expect(() =>
      createCanonicalByteArray(new Proxy(new Uint8Array([1]), {}), 1),
    ).toThrow();
    expect(() =>
      createCanonicalByteArray(new Uint8Array(new SharedArrayBuffer(1)), 1),
    ).toThrow();
  });
});

it('mints byte data properties without inherited array index hooks', () => {
  const previous = Object.getOwnPropertyDescriptor(Array.prototype, '0');
  const source = new Uint8Array([1, 2, 255]);
  let calls = 0;
  let bytes: readonly number[] | undefined;
  Object.defineProperty(Array.prototype, '0', {
    configurable: true,
    get: () => {
      calls++;
      return 99;
    },
    set: () => {
      calls++;
    },
  });
  try {
    bytes = createCanonicalByteArray(source, 3);
  } finally {
    if (previous) Object.defineProperty(Array.prototype, '0', previous);
    else Reflect.deleteProperty(Array.prototype, '0');
  }
  expect(calls).toBe(0);
  expect(bytes).toEqual([1, 2, 255]);
  expect(canonicalJsonStringify(bytes)).toBe('[1,2,255]');
});
