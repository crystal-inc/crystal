import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import {
  attachFilePreviewCachePolicy,
  previewBytesQueryOptions,
  previewDocumentQueryOptions,
  PREVIEW_CACHE_BYTES,
  PREVIEW_CACHE_RETENTION_MS,
} from '@/shared/file-preview/queries/filePreviewCache';

const clients: QueryClient[] = [];
afterEach(() => {
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function owner() {
  const client = new QueryClient();
  clients.push(client);
  const retire = attachFilePreviewCachePolicy(client);
  return { client, retire };
}
function response(text: string) {
  return new Response(new TextEncoder().encode(text));
}

it('reuses the same immutable snapshot after close, and keys changed snapshots separately', async () => {
  const { client } = owner();
  const fetch = vi.fn(async () => response('first'));
  vi.stubGlobal('fetch', fetch);
  const first = await client.fetchQuery(
    previewBytesQueryOptions('data:text/plain,first'),
  );
  expect(
    await client.fetchQuery(previewBytesQueryOptions('data:text/plain,first')),
  ).toBe(first);
  await client.fetchQuery(previewBytesQueryOptions('data:text/plain,second'));
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  'asset://local/file.docx',
  'blob:revocable',
  'http://crystal-file.localhost/grant?mtime=123',
])(
  'revalidates mutable/revocable %s and only reuses a parse after matching fresh bytes',
  async (src) => {
    const { client } = owner();
    const fetch = vi.fn(async () => response('first'));
    const parse = vi.fn(async () => ({ text: 'parsed' }));
    vi.stubGlobal('fetch', fetch);
    const read = async () => {
      const bytes = await client.fetchQuery(previewBytesQueryOptions(src));
      return client.fetchQuery(previewDocumentQueryOptions(src, bytes, parse));
    };
    const first = await read();
    expect(await read()).toBe(first);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(parse).toHaveBeenCalledTimes(1);
    fetch.mockImplementationOnce(async () => response('changed'));
    await read();
    expect(parse).toHaveBeenCalledTimes(2);
    fetch.mockImplementationOnce(
      async () => new Response(null, { status: 404 }),
    );
    await expect(read()).rejects.toThrow('File unavailable');
    expect(parse).toHaveBeenCalledTimes(2);
  },
);

it('does not reuse parsed content across a changed source/version', async () => {
  const { client } = owner();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response('same content')),
  );
  const parse = vi.fn(async () => ({ text: 'parsed' }));
  for (const src of ['asset://file?mtime=1', 'asset://file?mtime=2']) {
    const bytes = await client.fetchQuery(previewBytesQueryOptions(src));
    await client.fetchQuery(previewDocumentQueryOptions(src, bytes, parse));
  }
  expect(parse).toHaveBeenCalledTimes(2);
});

it('aborts and fences a byte fill when its account/query owner clears', async () => {
  const { client } = owner();
  let finish!: (response: Response) => void;
  let signal: AbortSignal | undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn((_src, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    }),
  );
  const pending = client.fetchQuery(
    previewBytesQueryOptions('data:text/plain,old'),
  );
  const rejected = expect(pending).rejects.toBeDefined();
  client.clear();
  expect(signal?.aborted).toBe(true);
  finish(response('late'));
  await rejected;
  await Promise.resolve();
  expect(client.getQueryCache().getAll()).toHaveLength(0);
});

it('disposes a late parse after retirement instead of publishing it', async () => {
  const { client, retire } = owner();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response('first')),
  );
  const bytes = await client.fetchQuery(
    previewBytesQueryOptions('data:text/plain,first'),
  );
  let finish!: (document: { dispose(): void }) => void;
  const parse = vi.fn(
    () =>
      new Promise<{ dispose(): void }>((resolve) => {
        finish = resolve;
      }),
  );
  const pending = client.fetchQuery(
    previewDocumentQueryOptions('data:text/plain,first', bytes, parse),
  );
  const rejected = expect(pending).rejects.toBeDefined();
  retire();
  const dispose = vi.fn();
  finish({ dispose });
  await rejected;
  await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce());
  expect(client.getQueryCache().getAll()).toHaveLength(0);
});

it('caps inactive parsed documents, pins observed previews, and disposes evictions', async () => {
  const { client } = owner();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response('first')),
  );
  const disposers = Array.from({ length: 4 }, () => vi.fn());
  const bytes = await client.fetchQuery(
    previewBytesQueryOptions('data:text/plain,first'),
  );
  const firstOptions = previewDocumentQueryOptions(
    'first',
    bytes,
    async () => ({ dispose: disposers[0]! }),
  );
  const observer = new QueryObserver(client, firstOptions);
  const close = observer.subscribe(() => undefined);
  await observer.refetch();
  for (let index = 1; index <= 3; index++) {
    await client.fetchQuery(
      previewDocumentQueryOptions(String(index), bytes, async () => ({
        dispose: disposers[index]!,
      })),
    );
  }
  expect(disposers[0]).not.toHaveBeenCalled();
  expect(disposers[1]).toHaveBeenCalledOnce();
  close();
  await Promise.resolve();
  expect(disposers[0]).toHaveBeenCalledOnce();
  expect(
    client.getQueryCache().findAll({ queryKey: ['file-preview-docx'] }),
  ).toHaveLength(2);
});

it('retires an oversized inactive parsed result and expires retained snapshots', async () => {
  const { client } = owner();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response('first')),
  );
  const bytes = await client.fetchQuery(
    previewBytesQueryOptions('data:text/plain,first'),
  );
  const dispose = vi.fn();
  await client.fetchQuery(
    previewDocumentQueryOptions('oversized', bytes, async () => ({
      payload: new Uint8Array(PREVIEW_CACHE_BYTES + 1),
      dispose,
    })),
  );
  expect(dispose).toHaveBeenCalledOnce();
  expect(
    client.getQueryCache().findAll({ queryKey: ['file-preview-docx'] }),
  ).toHaveLength(0);
  vi.useFakeTimers();
  const observer = new QueryObserver(
    client,
    previewBytesQueryOptions('data:text/plain,timed'),
  );
  const close = observer.subscribe(() => undefined);
  await observer.refetch();
  close();
  await vi.advanceTimersByTimeAsync(PREVIEW_CACHE_RETENTION_MS + 1);
  expect(
    client
      .getQueryCache()
      .find({ queryKey: ['file-preview-bytes', 'data:text/plain,timed'] }),
  ).toBeUndefined();
});

it('bounds aggregate retained snapshot bytes rather than only the document count', async () => {
  const { client } = owner();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array(10 * 1024 * 1024))),
  );
  for (let index = 0; index < 4; index++) {
    await client.fetchQuery(
      previewBytesQueryOptions(`data:application/octet-stream,${index}`),
    );
  }
  expect(
    client.getQueryCache().findAll({ queryKey: ['file-preview-bytes'] }),
  ).toHaveLength(3);
  expect(
    client.getQueryCache().find({
      queryKey: ['file-preview-bytes', 'data:application/octet-stream,0'],
    }),
  ).toBeUndefined();
});

it('retires only preview queries and can reinstall after owner effect replay', async () => {
  const { client, retire } = owner();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response('first')),
  );
  client.setQueryData(['unrelated'], 'kept');
  const src = 'data:text/plain,first';
  await client.fetchQuery(previewBytesQueryOptions(src));
  retire();
  expect(
    client.getQueryCache().findAll({ queryKey: ['file-preview-bytes'] }),
  ).toHaveLength(0);
  expect(client.getQueryData(['unrelated'])).toBe('kept');
  const retireAgain = attachFilePreviewCachePolicy(client);
  const bytes = await client.fetchQuery(previewBytesQueryOptions(src));
  const dispose = vi.fn();
  await client.fetchQuery(
    previewDocumentQueryOptions(src, bytes, async () => ({ dispose })),
  );
  retireAgain();
  expect(dispose).toHaveBeenCalledOnce();
  expect(client.getQueryData(['unrelated'])).toBe('kept');
});

it('releases inactive failed/disabled query closures and their GC timers while preserving in-flight parses', async () => {
  vi.useFakeTimers();
  const { client, retire } = owner();
  const bytes = {
    bytes: new ArrayBuffer(1024),
    contentKey: 'content',
    retainedBytes: 1024,
  };
  const failed = client.fetchQuery(
    previewDocumentQueryOptions('failed', bytes, async () => {
      throw new Error('Unsupported document');
    }),
  );
  await expect(failed).rejects.toThrow('Unsupported document');
  await Promise.resolve();
  expect(client.getQueryCache().getAll()).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);

  let finish!: (document: { text: string }) => void;
  let signal!: AbortSignal;
  const pending = client.fetchQuery(
    previewDocumentQueryOptions('pending', bytes, (_bytes, currentSignal) => {
      signal = currentSignal;
      return new Promise<{ text: string }>((resolve) => {
        finish = resolve;
      });
    }),
  );
  const disabled = new QueryObserver(
    client,
    previewDocumentQueryOptions('disabled', undefined, async () => ({
      text: 'unused',
    })),
  );
  const close = disabled.subscribe(() => undefined);
  close();
  await Promise.resolve();
  await Promise.resolve();
  expect(
    client
      .getQueryCache()
      .findAll({ queryKey: ['file-preview-docx', 'disabled'] }),
  ).toHaveLength(0);
  expect(
    client
      .getQueryCache()
      .findAll({ queryKey: ['file-preview-docx', 'pending'] }),
  ).toHaveLength(1);
  expect(signal.aborted).toBe(false);
  finish({ text: 'ready' });
  await pending;
  expect(
    client
      .getQueryCache()
      .findAll({ queryKey: ['file-preview-docx', 'pending'] }),
  ).toHaveLength(1);
  retire();
  await Promise.resolve();
  expect(vi.getTimerCount()).toBe(0);
});
