import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  canonicalJsonByteLength,
  canonicalJsonStringify,
  cloneCanonicalJson,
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
  it('digests bytes and the equivalent ASCII string identically', () => {
    expect(sha256Bytes(new TextEncoder().encode('abc'))).toBe(sha256('abc'));
  });

  it('digests non-UTF-8 bytes without corrupting them', () => {
    // 0xFF is not valid UTF-8. Round-tripping through a string would replace it
    // with U+FFFD and silently hash a different payload.
    const a = sha256Bytes(new Uint8Array([0xff, 0x00, 0xfe]));
    const b = sha256Bytes(new Uint8Array([0xff, 0x00, 0xfd]));
    expect(a).not.toBe(b);
  });

  it('matches a known SHA-256 vector', () => {
    expect(sha256('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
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
