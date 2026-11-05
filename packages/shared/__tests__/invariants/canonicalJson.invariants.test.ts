import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  createCanonicalByteArray,
  canonicalJsonByteLength,
  hashCanonicalJsonValue,
  canonicalJsonStringify,
  cloneCanonicalJson,
} from '../../src/canonicalJson';

describe('canonicalJsonByteLength', () => {
  it('matches the UTF-8 byte length of canonical JSON', () => {
    fc.assert(
      fc.property(fc.jsonValue({ maxDepth: 8 }), (value) => {
        expect(canonicalJsonByteLength(value)).toBe(
          new TextEncoder().encode(canonicalJsonStringify(value)).length,
        );
      }),
      { numRuns: 500 },
    );
  });

  it('stops at the byte bound before inspecting later properties', () => {
    let getterInvoked = false;
    const value = ['x'.repeat(128), null];
    Object.defineProperty(value, '1', {
      enumerable: true,
      configurable: true,
      get() {
        getterInvoked = true;
        throw new Error('getter invoked');
      },
    });

    expect(() => canonicalJsonByteLength(value, 32)).toThrow(/byte bound/i);
    expect(getterInvoked).toBe(false);
  });

  it('counts a representative one-megabyte value exactly', () => {
    const value = Array.from({ length: 128 }, () => 'é'.repeat(4096));
    const expected = new TextEncoder().encode(canonicalJsonStringify(value));

    expect(expected.length).toBeGreaterThan(1_000_000);
    expect(canonicalJsonByteLength(value)).toBe(expected.length);
  });
});

it('codec-owned bytes preserve raw JSON, hashes, byte budgets and input ownership', () => {
  fc.assert(
    fc.property(fc.uint8Array({ maxLength: 4096 }), (input) => {
      const raw = { bytes: Array.from(input), label: 'Żółć' };
      const owned = {
        bytes: createCanonicalByteArray(input, 4096),
        label: 'Żółć',
      };
      input.fill(17);
      const text = canonicalJsonStringify(raw);
      const byteLength = new TextEncoder().encode(text).length;

      expect(canonicalJsonStringify(owned)).toBe(text);
      expect(hashCanonicalJsonValue(owned)).toBe(hashCanonicalJsonValue(raw));
      expect(canonicalJsonByteLength(owned, byteLength)).toBe(byteLength);
      expect(() => canonicalJsonByteLength(owned, byteLength - 1)).toThrow(
        /byte bound/i,
      );
      expect(cloneCanonicalJson(owned).bytes).toBe(owned.bytes);
      expect(cloneCanonicalJson(raw).bytes).not.toBe(raw.bytes);
    }),
    {
      numRuns: 200,
      examples: [
        [new Uint8Array()],
        [new Uint8Array([0, 9, 10, 99, 100, 255])],
      ],
    },
  );
});
