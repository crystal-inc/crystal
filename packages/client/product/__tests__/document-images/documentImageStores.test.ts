import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { computeImageHash } from '@repo/shared';
import { openDocumentImageCache } from '@/features/document-images/documentImageCache';
import { createDocumentImageStores } from '@/features/document-images/documentImageStores';

const bytes = new Uint8Array([137, 80, 78, 71, 4, 5, 6]);
const key = computeImageHash(bytes);

function stores(
  options: {
    indexedDB?: IDBFactory;
    accountId?: string;
    memoryBytes?: number;
    remote?: Map<string, Uint8Array>;
  } = {},
) {
  const indexedDB = options.indexedDB ?? new IDBFactory();
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const enqueue = vi.fn(async () => undefined);
  const remote = options.remote ?? new Map();
  const created = createDocumentImageStores({
    baseUrl: 'https://api.test',
    fetch: async (url, init) => {
      requests.push({
        url: String(url),
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      const found = remote.get(String(url).split('/').at(-1)!);
      return found ? new Response(found) : new Response(null, { status: 404 });
    },
    originHeaders: (workspaceId): Record<string, string> =>
      workspaceId === 'shared' ? { 'x-crystal-resource-link': 'link-1' } : {},
    cache: openDocumentImageCache({
      accountId: options.accountId ?? 'a',
      indexedDB,
    }),
    enqueue,
    memoryBytes: options.memoryBytes,
  });
  return { ...created, requests, enqueue, indexedDB };
}

describe('document image stores', () => {
  it('drains only this document and propagates a rejected outbox write', async () => {
    const { provider, enqueue, dispose } = stores();
    const store = provider('w')!;
    let reject!: (error: Error) => void;
    enqueue.mockImplementationOnce(
      () =>
        new Promise<undefined>((_, fail) => {
          reject = fail;
        }),
    );
    store.put(key, bytes);
    const drain = store.flush!();
    await provider('other')!.flush!();
    reject(new Error('outbox unavailable'));
    await expect(drain).rejects.toThrow('outbox unavailable');
    await store.flush!();
    dispose();
  });

  it('queues a new image for sync in the same step that takes it', () => {
    const { provider, enqueue } = stores();
    provider('w')!.put(key, bytes);
    expect(enqueue).toHaveBeenCalledWith('w', key, bytes);
    expect(provider('w')!.peek(key)).toEqual(bytes);
  });

  it('reads an image another client published, through the share link that opened the document', async () => {
    const { provider, requests } = stores({ remote: new Map([[key, bytes]]) });
    expect(await provider('shared')!.load(key)).toEqual(bytes);
    expect(requests).toEqual([
      {
        url: `https://api.test/rpc/documents/shared/images/${key}`,
        headers: { 'x-crystal-resource-link': 'link-1' },
      },
    ]);
    expect(provider('shared')!.peek(key)).toEqual(bytes);
  });

  it('answers from this device before the network, and only for the same account', async () => {
    const indexedDB = new IDBFactory();
    const first = stores({ indexedDB });
    first.provider('w')!.put(key, bytes);
    await vi.waitFor(async () =>
      expect(
        await openDocumentImageCache({ accountId: 'a', indexedDB }).read(
          'w',
          key,
        ),
      ).toEqual(bytes),
    );
    first.dispose();
    const again = stores({ indexedDB });
    expect(await again.provider('w')!.load(key)).toEqual(bytes);
    expect(again.requests).toEqual([]);
    const other = stores({ indexedDB, accountId: 'b' });
    expect(await other.provider('w')!.load(key)).toBeNull();
    expect(other.requests).toHaveLength(1);
  });

  it('keeps memory within its byte budget, dropping the least recently read', async () => {
    const a = new Uint8Array(6).fill(1);
    const b = new Uint8Array(6).fill(2);
    const { provider } = stores({ memoryBytes: 10 });
    const store = provider('w')!;
    store.put(computeImageHash(a), a);
    store.put(computeImageHash(b), b);
    expect(store.peek(computeImageHash(a))).toBeNull();
    expect(store.peek(computeImageHash(b))).toEqual(b);
  });

  it('shares one fetch between concurrent readers', async () => {
    const { provider, requests } = stores({ remote: new Map([[key, bytes]]) });
    await Promise.all([provider('w')!.load(key), provider('w')!.load(key)]);
    expect(requests).toHaveLength(1);
  });

  it('answers nothing once its account session ended', () => {
    const { provider, dispose } = stores();
    dispose();
    expect(provider('w')).toBeNull();
  });
});
