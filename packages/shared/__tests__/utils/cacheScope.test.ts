import { describe, expect, it } from 'vitest';
import { createCacheScope } from '../../src/utils/cacheScope';

describe('createCacheScope', () => {
  it('keeps cache data in independent owner scopes', () => {
    const first = createCacheScope();
    const second = createCacheScope();
    const firstMap = first.map<string, number>();
    const secondMap = second.map<string, number>();

    firstMap.set('value', 1);
    secondMap.set('value', 2);

    expect(firstMap.get('value')).toBe(1);
    expect(secondMap.get('value')).toBe(2);
  });

  it('clears maps, sets and slots and invalidates asynchronous tokens', () => {
    const scope = createCacheScope();
    const map = scope.map<string, object>();
    const set = scope.set<object>();
    const slot = scope.slot<object | null>(null);
    const token = scope.capture();
    map.set('value', {});
    set.add({});
    slot.current = {};

    scope.clear();

    expect(map.size).toBe(0);
    expect(set.size).toBe(0);
    expect(slot.current).toBeNull();
    expect(scope.isCurrent(token)).toBe(false);
    expect(scope.isCurrent(scope.capture())).toBe(true);
  });

  it('bounds maps without adding work to their read path', () => {
    const scope = createCacheScope();
    const cache = scope.boundedMap<string, number>(2);
    cache.set('first', 1);
    cache.set('second', 2);

    expect(cache.get('first')).toBe(1);
    cache.set('third', 3);

    expect([...cache.entries()]).toEqual([
      ['second', 2],
      ['third', 3],
    ]);
    expect(cache.has('first')).toBe(false);
    scope.dispose();
    expect(cache.size).toBe(0);
  });

  it('rejects an invalid bounded-map capacity', () => {
    const scope = createCacheScope();
    expect(() => scope.boundedMap(0)).toThrow(RangeError);
    expect(() => scope.boundedMap(1.5)).toThrow(RangeError);
  });

  it('disposes idempotently and cannot retain newly registered caches', () => {
    const scope = createCacheScope();
    const map = scope.map<string, number>();
    map.set('value', 1);
    const token = scope.capture();

    scope.dispose();
    scope.dispose();

    expect(scope.disposed).toBe(true);
    expect(map.size).toBe(0);
    expect(scope.isCurrent(token)).toBe(false);
    expect(() => scope.map()).toThrow('disposed scope');
  });

  it('owns cleanup for an existing cache without wrapping its reads', () => {
    const scope = createCacheScope();
    const cache = new Map([['node', 1]]);
    scope.own(() => cache.clear());

    scope.dispose();

    expect(cache.size).toBe(0);
  });

  it('disposes every owned cache even when one cleanup fails', () => {
    const scope = createCacheScope();
    const cleared: string[] = [];
    scope.own(() => cleared.push('first'));
    scope.own(() => {
      throw new Error('broken cleanup');
    });
    scope.own(() => cleared.push('last'));

    expect(() => scope.dispose()).toThrow(AggregateError);

    expect(cleared).toEqual(['last', 'first']);
    expect(scope.disposed).toBe(true);
    expect(() => scope.map()).toThrow('disposed scope');
    expect(() => scope.dispose()).not.toThrow();
  });
});
