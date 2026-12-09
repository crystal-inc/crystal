import { describe, expect, it } from 'vitest';
import {
  emptyPersistentOrderedMap,
  persistentOrderedMapFrom,
} from '../../src/collections/PersistentOrderedMap';

describe('PersistentOrderedMap', () => {
  it('path-copies updates while preserving old snapshots and insertion order', () => {
    const first = persistentOrderedMapFrom<string, number>([
      ['a', 1],
      ['b', 2],
    ] as const);
    const second = first.withEntry('a', 3).withEntry('c', 4);

    expect([...first]).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
    expect([...second]).toEqual([
      ['a', 3],
      ['b', 2],
      ['c', 4],
    ]);
    expect(second.withEntry('c', 4)).toBe(second);
  });

  it('removes without mutating the prior snapshot', () => {
    const first = persistentOrderedMapFrom<string, number>([['a', 1]] as const);
    const second = first.without('a');

    expect(first.has('a')).toBe(true);
    expect(second.has('a')).toBe(false);
    expect(second.without('missing')).toBe(second);
  });

  it('exposes only a frozen ReadonlyMap surface at runtime', () => {
    const map = emptyPersistentOrderedMap<string, number>();
    const mutable = map as unknown as Map<string, number>;

    expect(Object.isFrozen(map)).toBe(true);
    expect(mutable.set).toBeUndefined();
    expect(mutable.delete).toBeUndefined();
    expect(mutable.clear).toBeUndefined();
    expect(() => Object.assign(map, { injected: true })).toThrow();
  });

  it('handles a 100k-entry selector update without enumerating the snapshot', () => {
    let map = emptyPersistentOrderedMap<number, number>();
    for (let index = 0; index < 100_000; index += 1)
      map = map.withEntry(index, index);
    const previous = map;
    const next = map.withEntry(50_000, -1);

    expect(previous.get(50_000)).toBe(50_000);
    expect(next.get(50_000)).toBe(-1);
    expect(next.size).toBe(100_000);
  }, 20_000);
});
