import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyBetween } from 'jittered-fractional-indexing';
import { fc, test } from '@fast-check/vitest';
import { indexAfter, indexBetween } from '../../../src/crdt/FractionalIndex';

/** Refuses anything that is not a well-formed order key, as every shipped reader's library does. */
const accepted = (key: string): boolean =>
  generateKeyBetween(key, null, { jitterBits: 0 }) > key;

/** A key some client could hold: any run of appends and inserts from nothing. */
const heldKey = fc
  .array(fc.constantFrom('append', 'before', 'halve'), { maxLength: 40 })
  .map((steps) => {
    let low: string | null = null;
    let key = generateKeyBetween(null, null);
    for (const step of steps) {
      if (step === 'append') {
        low = key;
        key = generateKeyBetween(key, null);
      } else if (step === 'before') {
        key = generateKeyBetween(null, key);
        low = null;
      } else key = generateKeyBetween(low, key);
    }
    return key;
  });

afterEach(() => vi.restoreAllMocks());

describe('appending an order key', () => {
  test.prop([heldKey])('lands after any key a client may hold', (held) => {
    for (const next of [indexAfter(held), indexBetween(held, null)]) {
      expect(next > held).toBe(true);
      expect(accepted(next)).toBe(true);
    }
  });

  test.prop([heldKey])(
    'leaves room for an insert on either side of it',
    (held) => {
      const next = indexAfter(held);
      const between = indexBetween(held, next);
      expect(between > held && between < next).toBe(true);
      expect(indexAfter(next) > next).toBe(true);
    },
  );

  it('keeps ten thousand siblings in order with short keys', () => {
    let last = indexAfter(null);
    for (let i = 0; i < 10_000; i += 1) {
      const next = indexAfter(last);
      if (!(next > last)) throw new Error(`${next} is not after ${last}`);
      last = next;
    }
    expect(last.length).toBeLessThanOrEqual(10);
  });

  it('gives two clients appending to the same list different keys', () => {
    const keys = new Set(Array.from({ length: 5_000 }, () => indexAfter('a5')));
    // Five thousand draws from 30 bits meet about 0.01 times.
    expect(keys.size).toBeGreaterThanOrEqual(4_999);
  });

  it('draws its randomness once, not once per bit', () => {
    const random = vi.spyOn(Math, 'random');
    indexAfter('a5');
    expect(random).toHaveBeenCalledTimes(1);
  });
});
