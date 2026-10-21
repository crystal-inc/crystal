import { afterEach, expect, it, vi } from 'vitest';
import type { ResourceCatalogEvent } from '@repo/api-contracts';
import { createHostedCatalogEvents } from '@repo/workspace/catalog';

afterEach(() => vi.useRealTimers());
const event = (seq: number): ResourceCatalogEvent => ({
  seq,
  kind: 'access-changed',
  resource: { kind: 'workspace', id: 'file' },
});
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
function publisherFixture() {
  const readers = new Set<(event: ResourceCatalogEvent) => void>();
  return {
    async publish(event: ResourceCatalogEvent) {
      for (const reader of readers) reader(event);
    },
    subscribe(
      signal?: AbortSignal,
    ): AsyncIterableIterator<ResourceCatalogEvent> {
      const queue: ResourceCatalogEvent[] = [];
      let waiting:
        | ((result: IteratorResult<ResourceCatalogEvent>) => void)
        | null = null;
      let closed = false;
      const reader = (event: ResourceCatalogEvent) => {
        if (waiting) {
          const resolve = waiting;
          waiting = null;
          resolve({ value: event, done: false });
        } else queue.push(event);
      };
      const close = () => {
        closed = true;
        readers.delete(reader);
        signal?.removeEventListener('abort', close);
        waiting?.({ value: undefined, done: true });
        waiting = null;
        return Promise.resolve({ value: undefined, done: true as const });
      };
      readers.add(reader);
      signal?.addEventListener('abort', close, { once: true });
      if (signal?.aborted) void close();
      return {
        next: () =>
          closed
            ? Promise.resolve({ value: undefined, done: true })
            : queue.length
              ? Promise.resolve({ value: queue.shift()!, done: false })
              : new Promise((resolve) => {
                  waiting = resolve;
                }),
        return: close,
        [Symbol.asyncIterator]() {
          return this;
        },
      };
    },
  };
}

it('shares one cursor, isolates readers, refreshes late subscribers and closes only after the last owner', async () => {
  const publisher = publisherFixture();
  const signals: AbortSignal[] = [];
  const open = vi.fn(async (_since: number, signal: AbortSignal) => {
    signals.push(signal);
    return publisher.subscribe(signal);
  });
  const source = createHostedCatalogEvents({ open, assertActive() {} });
  const first = vi.fn(),
    second = vi.fn();
  const stopBad = source.subscribe(() => {
    throw Error('bad reader');
  });
  const stopFirst = source.subscribe(first);
  const stopSecond = source.subscribe(second);
  try {
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledWith(null);
    await publisher.publish(event(4));
    await flush();
    expect(second).toHaveBeenCalledWith(event(4));
    stopFirst();
    stopBad();
    expect(signals[0]!.aborted).toBe(false);
    const late = vi.fn();
    const stopLate = source.subscribe(late);
    expect(late).toHaveBeenCalledExactlyOnceWith(null);
    stopSecond();
    await publisher.publish(event(5));
    await flush();
    expect(late).toHaveBeenCalledWith(event(5));
    stopLate();
    expect(signals[0]!.aborted).toBe(true);
    const stopAgain = source.subscribe(() => {});
    await flush();
    expect(open).toHaveBeenLastCalledWith(5, expect.any(AbortSignal));
    stopAgain();
  } finally {
    stopFirst();
    stopSecond();
    stopBad();
    source.destroy();
  }
});

it('reconnects at the last cursor, skips duplicates and still delivers resync-required', async () => {
  vi.useFakeTimers();
  const publisher = publisherFixture();
  const iterators: ReturnType<typeof publisher.subscribe>[] = [];
  const open = vi.fn(async (_since: number, signal: AbortSignal) => {
    const iterator = publisher.subscribe(signal);
    iterators.push(iterator);
    return iterator;
  });
  const source = createHostedCatalogEvents({ open, assertActive() {} });
  const listener = vi.fn();
  const stop = source.subscribe(listener);
  try {
    await flush();
    await publisher.publish(event(5));
    await flush();
    await iterators[0]!.return?.();
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(open).toHaveBeenLastCalledWith(5, expect.any(AbortSignal));
    listener.mockClear();
    await publisher.publish(event(5));
    await flush();
    expect(listener).not.toHaveBeenCalled();
    await publisher.publish({ seq: 0, kind: 'resync-required' });
    await flush();
    expect(listener).toHaveBeenCalledWith({ seq: 0, kind: 'resync-required' });
  } finally {
    stop();
    source.destroy();
  }
});

it('cannot resurrect a stream that opens after all owners ended', async () => {
  const publisher = publisherFixture();
  let resolve!: (value: ReturnType<typeof publisher.subscribe>) => void;
  const pending = new Promise<ReturnType<typeof publisher.subscribe>>(
    (done) => {
      resolve = done;
    },
  );
  const controller = new AbortController();
  const source = createHostedCatalogEvents({
    open: () => pending,
    assertActive() {},
    signal: controller.signal,
  });
  const listener = vi.fn();
  const stop = source.subscribe(listener);
  stop();
  controller.abort();
  const iterator = publisher.subscribe();
  const close = vi.spyOn(iterator, 'return');
  resolve(iterator);
  await flush();
  expect(close).toHaveBeenCalledOnce();
  expect(listener).not.toHaveBeenCalled();
  expect(() => source.subscribe(listener)).toThrow('released');
});
