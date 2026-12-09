import { describe, expect, it } from 'vitest';
import {
  consumeStream,
  inspectStream,
} from '@/features/agent/application/eventStreamIteration';

function source(items: number[], fail?: Error) {
  const state = { returned: 0, delivered: [] as number[] };
  const iterable: AsyncIterable<number> = {
    [Symbol.asyncIterator]() {
      let index = 0;
      return {
        async next() {
          if (index < items.length)
            return { done: false, value: items[index++]! };
          if (fail) throw fail;
          return { done: true, value: undefined };
        },
        async return() {
          state.returned++;
          return { done: true, value: undefined };
        },
      };
    },
  };
  return { iterable, state };
}

describe('consumeStream', () => {
  it('delivers every item in order', async () => {
    const { iterable, state } = source([1, 2, 3]);
    await consumeStream(iterable, (item) => state.delivered.push(item));
    expect(state.delivered).toEqual([1, 2, 3]);
    expect(state.returned).toBe(0);
  });

  it('closes the source when the reader throws', async () => {
    const { iterable, state } = source([1, 2]);
    await expect(
      consumeStream(iterable, () => {
        throw new Error('reader');
      }),
    ).rejects.toThrow('reader');
    expect(state.returned).toBe(1);
  });

  it('propagates a failing source without closing it', async () => {
    const { iterable, state } = source([1], new Error('transport'));
    await expect(consumeStream(iterable, () => undefined)).rejects.toThrow(
      'transport',
    );
    expect(state.returned).toBe(0);
  });
});

describe('inspectStream', () => {
  it('inspects each item before the reader sees it', async () => {
    const { iterable } = source([1, 2]);
    const seen: string[] = [];
    await consumeStream(
      inspectStream(iterable, (item) => {
        seen.push(`inspect ${item}`);
        return true;
      }),
      (item) => seen.push(`read ${item}`),
    );
    expect(seen).toEqual(['inspect 1', 'read 1', 'inspect 2', 'read 2']);
  });

  it('ends at a refused item and closes the source once', async () => {
    const { iterable, state } = source([1, 2, 3]);
    const read: number[] = [];
    const stream = inspectStream(iterable, (item) => item < 2);
    await consumeStream(stream, (item) => read.push(item));
    expect(read).toEqual([1]);
    expect(state.returned).toBe(1);
  });

  it('closes the source when the reader leaves early', async () => {
    const { iterable, state } = source([1, 2, 3]);
    const iterator = inspectStream(iterable, () => true)[
      Symbol.asyncIterator
    ]();
    await iterator.next();
    await iterator.return?.();
    await iterator.return?.();
    expect(state.returned).toBe(1);
  });
});
