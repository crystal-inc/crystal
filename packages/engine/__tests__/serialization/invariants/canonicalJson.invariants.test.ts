import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canonicalJsonByteLength,
  canonicalJsonStringify,
} from '../../../src/serialization';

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
