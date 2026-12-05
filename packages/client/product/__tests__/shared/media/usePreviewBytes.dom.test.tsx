import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { previewBytesQueryOptions } from '@/shared/file-preview/queries/filePreviewCache';
import { usePreviewBytes } from '@/shared/file-preview/queries/usePreviewBytes';

afterEach(() => vi.unstubAllGlobals());

it('withholds cached mutable bytes and parsed identity until the reopened source validates', async () => {
  const client = new QueryClient();
  const src = 'http://crystal-file.localhost/grant?mtime=123';
  let finish!: (response: Response) => void;
  const fetch = vi.fn(async () => new Response(new Uint8Array([1])));
  vi.stubGlobal('fetch', fetch);
  await client.fetchQuery(previewBytesQueryOptions(src));
  fetch.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  const { result, unmount } = renderHook(() => usePreviewBytes(src), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(result.current.isFetching).toBe(true);
  expect(result.current.data).toBeUndefined();
  expect(result.current.snapshot).toBeUndefined();
  await act(async () => finish(new Response(new Uint8Array([2]))));
  await waitFor(() => expect(result.current.data).toBeDefined());
  expect(Array.from(new Uint8Array(result.current.data!))).toEqual([2]);
  fetch.mockImplementationOnce(async () => new Response(null, { status: 404 }));
  await act(async () =>
    client.invalidateQueries({ queryKey: ['file-preview-bytes', src] }),
  );
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.data).toBeUndefined();
  expect(result.current.snapshot).toBeUndefined();
  unmount();
  client.clear();
});
