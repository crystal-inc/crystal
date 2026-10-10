import { describe, expect, it, vi } from 'vitest';
import {
  createCacheScope,
  createCachedSnapshotSource,
} from '../../src/utils/cacheScope';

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

describe('subscribed cache snapshots', () => {
  it('shares exact snapshots, disposes after the last subscriber and rejects retired notifications across remount', () => {
    const fallback: readonly number[] = [];
    let value = 1;
    const callbacks: (() => void)[] = [];
    const source = createCachedSnapshotSource<readonly number[]>({
      fallback,
      read: () => [value],
      equal: (a, b) =>
        a.length === b.length && a.every((entry, i) => entry === b[i]),
      subscribe: (notify) => {
        callbacks.push(notify);
        return () => {};
      },
    });
    const notify = vi.fn();
    const firstStop = source.subscribe(notify);
    const secondStop = source.subscribe(notify);
    const first = source.getSnapshot();
    expect(source.getSnapshot()).toBe(first);
    firstStop();
    expect(source.getSnapshot()).toBe(first);
    callbacks[0]!();
    expect(notify).not.toHaveBeenCalled();
    value = 2;
    callbacks[1]!();
    expect(notify).toHaveBeenCalledOnce();
    expect(source.getSnapshot()).toEqual([2]);
    secondStop();
    secondStop();
    expect(source.getSnapshot()).toBe(fallback);
    const remountedStop = source.subscribe(notify);
    expect(source.getSnapshot()).toEqual([2]);
    notify.mockClear();
    callbacks[1]!();
    expect(notify).not.toHaveBeenCalled();
    remountedStop();
    expect(source.getSnapshot()).toBe(fallback);
  });

  it.each(['subscribe', 'unsubscribe'] as const)(
    'clears retained snapshots when foreign %s throws',
    (stage) => {
      const fallback = null;
      const source = createCachedSnapshotSource<object | null>({
        fallback,
        read: () => ({}),
        equal: Object.is,
        subscribe: () => {
          if (stage === 'subscribe') throw new Error('subscribe failed');
          return () => {
            throw new Error('unsubscribe failed');
          };
        },
      });
      expect(source.getSnapshot()).not.toBeNull();
      if (stage === 'subscribe')
        expect(() => source.subscribe(() => {})).toThrow('subscribe failed');
      else {
        const stop = source.subscribe(() => {});
        expect(stop).toThrow('unsubscribe failed');
        expect(stop).not.toThrow();
      }
      expect(source.getSnapshot()).toBe(fallback);
    },
  );
});

it.each(['read', 'equal'] as const)(
  'rejects a retired %s result when its source remounts synchronously',
  (stage) => {
    const fallback: readonly number[] = [];
    let value = 1,
      retire = () => {},
      reenter = false;
    const reenterOnce = () => {
      if (reenter) {
        reenter = false;
        retire();
      }
    };
    const source = createCachedSnapshotSource<readonly number[]>({
      fallback,
      read: () => {
        const next = [value];
        if (stage === 'read') reenterOnce();
        return next;
      },
      equal: (a, b) => {
        if (stage === 'equal') reenterOnce();
        return a.length === b.length && a.every((entry, i) => entry === b[i]);
      },
      subscribe: () => () => {},
    });
    let stop = source.subscribe(() => {});
    const initial = source.getSnapshot();
    retire = () => {
      stop();
      value = 2;
      stop = source.subscribe(() => {});
    };
    value = 3;
    reenter = true;
    expect(source.getSnapshot()).toBe(fallback);
    expect(source.getSnapshot()).toEqual([2]);
    expect(source.getSnapshot()).not.toBe(initial);
    stop();
  },
);

it('deactivates a snapshot subscription before foreign teardown notifies or calls cleanup again', () => {
  let stop = () => {};
  const notify = vi.fn();
  const cleanup = vi.fn<(callback: () => void) => void>((callback) => {
    callback();
    stop();
  });
  const source = createCachedSnapshotSource({
    fallback: null,
    read: () => 'live',
    equal: Object.is,
    subscribe: (callback) => () => cleanup(callback),
  });
  stop = source.subscribe(notify);
  expect(source.getSnapshot()).toBe('live');
  expect(stop).not.toThrow();
  expect(cleanup).toHaveBeenCalledOnce();
  expect(notify).not.toHaveBeenCalled();
  expect(source.getSnapshot()).toBeNull();
});
