import { describe, it, expect, vi } from 'vitest';
import { makeStream } from '@/features/workspace-surface/internal/asyncStream';

describe('makeStream', () => {
  it('lazily subscribes only when iteration starts (not on factory call)', () => {
    const subscribe = vi.fn(() => () => {});
    const stream = makeStream<number>(undefined, subscribe);
    expect(subscribe).not.toHaveBeenCalled();

    const iter = stream[Symbol.asyncIterator]();
    expect(subscribe).toHaveBeenCalledTimes(1);
    void iter.return?.();
  });

  it('pushes events to a waiting consumer in order', async () => {
    let push: ((n: number) => void) | null = null;
    const stream = makeStream<number>(undefined, (p) => {
      push = p;
      return () => {};
    });
    const iter = stream[Symbol.asyncIterator]();
    const first = iter.next();
    push!(1);
    expect((await first).value).toBe(1);

    const second = iter.next();
    push!(2);
    expect((await second).value).toBe(2);
    void iter.return?.();
  });

  it('queues events when no consumer is waiting, drains in FIFO order', async () => {
    let push: ((n: number) => void) | null = null;
    const stream = makeStream<number>(undefined, (p) => {
      push = p;
      return () => {};
    });
    const iter = stream[Symbol.asyncIterator]();
    push!(10);
    push!(20);
    push!(30);
    expect((await iter.next()).value).toBe(10);
    expect((await iter.next()).value).toBe(20);
    expect((await iter.next()).value).toBe(30);
    void iter.return?.();
  });

  it('completes the iterator when the abort signal fires', async () => {
    const ctrl = new AbortController();
    const unsubscribe = vi.fn();
    const stream = makeStream<number>(ctrl.signal, () => unsubscribe);
    const iter = stream[Symbol.asyncIterator]();

    const pending = iter.next();
    ctrl.abort();
    const result = await pending;
    expect(result.done).toBe(true);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('return() unsubscribes and completes pending iteration', async () => {
    const unsubscribe = vi.fn();
    const stream = makeStream<number>(undefined, () => unsubscribe);
    const iter = stream[Symbol.asyncIterator]();
    const pending = iter.next();
    const r = await iter.return!();
    expect(r.done).toBe(true);
    expect((await pending).done).toBe(true);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('drops pushes that arrive after completion (no leak through return())', async () => {
    let push: ((n: number) => void) | null = null;
    const stream = makeStream<number>(undefined, (p) => {
      push = p;
      return () => {};
    });
    const iter = stream[Symbol.asyncIterator]();
    await iter.return!();
    expect(() => push!(99)).not.toThrow();
    const next = await iter.next();
    expect(next.done).toBe(true);
  });
});
