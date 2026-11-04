import { expect, it, vi } from 'vitest';
import { nextUntilAborted } from '../../src/utils/nextUntilAborted';

it('releases an owned producer on abort when both next and return remain pending', async () => {
  const owner = new AbortController();
  let late!: (value: IteratorResult<number>) => void;
  const held = new Promise<IteratorResult<number>>((resolve) => {
    late = resolve;
  });
  const close = vi.fn(
    () => new Promise<IteratorResult<number>>(() => undefined),
  );
  const iterator: AsyncIterator<number> = { next: () => held, return: close };
  const finalized = vi.fn();
  const producer = (async () => {
    try {
      return await nextUntilAborted(iterator, owner.signal);
    } finally {
      finalized();
    }
  })();
  owner.abort();
  expect(await producer).toEqual({ done: true, value: undefined });
  expect(finalized).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  late({ done: false, value: 99 });
  expect(await producer).toEqual({ done: true, value: undefined });
});

it('removes each completed read listener instead of retaining a shared pending abort race', async () => {
  const owner = new AbortController();
  const added = vi.spyOn(owner.signal, 'addEventListener');
  const removed = vi.spyOn(owner.signal, 'removeEventListener');
  const close = vi.fn();
  const iterator: AsyncIterator<number> = {
    next: async () => ({ done: false, value: 1 }),
    return: close,
  };
  for (let index = 0; index < 100; index++)
    expect(await nextUntilAborted(iterator, owner.signal)).toEqual({
      done: false,
      value: 1,
    });
  expect(added).toHaveBeenCalledTimes(100);
  expect(removed).toHaveBeenCalledTimes(100);
  owner.abort();
  expect(close).not.toHaveBeenCalled();
});

it('preserves the original read failure and ignores cleanup failures after abort', async () => {
  const failure = new Error('source failed');
  const original: AsyncIterator<number> = {
    next: async () => {
      throw failure;
    },
  };
  await expect(
    nextUntilAborted(original, new AbortController().signal),
  ).rejects.toBe(failure);
  const owner = new AbortController();
  owner.abort();
  const next = vi.fn();
  const stopped: AsyncIterator<number> = {
    next,
    return: () => {
      throw new Error('close failed');
    },
  };
  expect(await nextUntilAborted(stopped, owner.signal)).toEqual({
    done: true,
    value: undefined,
  });
  expect(next).not.toHaveBeenCalled();
});
