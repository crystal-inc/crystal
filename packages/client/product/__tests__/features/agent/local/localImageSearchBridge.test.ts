import { expect, it, vi } from 'vitest';
import { createLocalImageSearchBridge } from '@/features/agent/local/localImageSearchBridge';

it('sends exactly query through the authenticated API', async () => {
  const search = vi.fn(
    async (_input: { query: string }, _options?: { signal?: AbortSignal }) => ({
      images: [],
    }),
  );
  const bridge = createLocalImageSearchBridge({
    api: { imageSearch: { search } },
    assertActive() {},
    hasLocalDocument: () => true,
    signal: new AbortController().signal,
  });
  await expect(
    bridge(
      { op: 'image-search', documentId: 'private-doc', query: 'coffee' },
      new AbortController().signal,
    ),
  ).resolves.toEqual({ op: 'image-search', images: [] });
  expect(search.mock.calls[0]?.[0]).toEqual({ query: 'coffee' });
});

it('requires a registered local document before network', async () => {
  const search = vi.fn();
  const bridge = createLocalImageSearchBridge({
    api: { imageSearch: { search } },
    assertActive() {},
    hasLocalDocument: () => false,
    signal: new AbortController().signal,
  });
  await expect(
    bridge(
      { op: 'image-search', documentId: 'closed', query: 'coffee' },
      new AbortController().signal,
    ),
  ).rejects.toThrow();
  expect(search).not.toHaveBeenCalled();
});

it('aborts and rejects a late result after the account or document changes', async () => {
  const controller = new AbortController();
  let registered = true;
  const search = vi.fn(
    async (_input: { query: string }, _options?: { signal?: AbortSignal }) => {
      controller.abort(new Error('account retired'));
      return { images: [] };
    },
  );
  const bridge = createLocalImageSearchBridge({
    api: { imageSearch: { search } },
    assertActive() {},
    hasLocalDocument: () => registered,
    signal: controller.signal,
  });
  await expect(
    bridge(
      { op: 'image-search', documentId: 'doc', query: 'coffee' },
      new AbortController().signal,
    ),
  ).rejects.toThrow('account retired');
  expect(search.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  const close = createLocalImageSearchBridge({
    api: {
      imageSearch: {
        search: async () => {
          registered = false;
          return { images: [] };
        },
      },
    },
    assertActive() {},
    hasLocalDocument: () => registered,
    signal: new AbortController().signal,
  });
  await expect(
    close(
      { op: 'image-search', documentId: 'doc', query: 'coffee' },
      new AbortController().signal,
    ),
  ).rejects.toThrow();
});
