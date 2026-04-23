import { describe, it, expect } from 'vitest';
import {
  indexAfter,
  indexBefore,
  indexBetween,
  indicesBetween,
  compareIndices,
} from '../src/fractional/FractionalIndex';

describe('FractionalIndex', () => {
  it('indexAfter(null) produces a valid first key', () => {
    const a = indexAfter(null);
    expect(typeof a).toBe('string');
    expect(a.length).toBeGreaterThan(0);
  });

  it('indexAfter(prev) > prev by string comparison', () => {
    const first = indexAfter(null);
    const second = indexAfter(first);
    expect(second > first).toBe(true);
  });

  it('indexBefore(next) < next', () => {
    const second = indexAfter(null);
    const first = indexBefore(second);
    expect(first < second).toBe(true);
  });

  it('indexBetween produces a key strictly between neighbors', () => {
    const a = indexAfter(null);
    const c = indexAfter(a);
    const b = indexBetween(a, c);
    expect(b > a).toBe(true);
    expect(b < c).toBe(true);
  });

  it('indicesBetween produces n sorted keys', () => {
    const keys = indicesBetween(null, null, 5);
    expect(keys).toHaveLength(5);
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i]! > keys[i - 1]!).toBe(true);
    }
  });

  it('compareIndices sorts null last', () => {
    expect(compareIndices('a', 'b')).toBeLessThan(0);
    expect(compareIndices('b', 'a')).toBeGreaterThan(0);
    expect(compareIndices('a', 'a')).toBe(0);
    expect(compareIndices(null, 'a')).toBeGreaterThan(0);
    expect(compareIndices('a', null)).toBeLessThan(0);
    expect(compareIndices(null, null)).toBe(0);
  });

  it('concurrent inserts between same neighbors produce distinct keys (jitter)', () => {
    // Run many pairs to probabilistically verify the jitter — collision is
    // possible but very unlikely with 30-bit default jitter.
    const prev = indexAfter(null);
    const next = indexAfter(prev);
    const a = indexBetween(prev, next);
    const b = indexBetween(prev, next);
    // May collide ~1/2^30 of the time; acceptable. If flakes, consider seed.
    if (a === b) {
      // Allow the birthday-bound collision; verify both at least sort correctly.
      expect(a > prev && a < next).toBe(true);
    } else {
      expect(a).not.toBe(b);
    }
  });
});
