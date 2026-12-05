import { describe, it, expect } from 'vitest';
import {
  indexAfter,
  indexBefore,
  indexBetween,
  indicesBetween,
  compareIndices,
} from '../../src/crdt/FractionalIndex';

describe('FractionalIndex', () => {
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
});
