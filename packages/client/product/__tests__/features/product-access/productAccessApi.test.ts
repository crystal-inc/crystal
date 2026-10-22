import { expect, it, vi } from 'vitest';
import { createProductAccessApi } from '@/features/product-access/productAccessApi';
import { signedInProductAuth } from '../auth/_testProductRuntime';
it('reads only the authenticated no-store access endpoint and validates its account', async () => {
  const { session } = signedInProductAuth();
  const fetch = vi.fn(async (_request: Request) =>
    Response.json({
      schemaVersion: 1,
      userId: 'test-user',
      edition: 'local',
      revision: '2',
    }),
  );
  const api = createProductAccessApi(session, {
    baseUrl: 'https://api.example.test',
    fetch,
  });
  expect((await api.read(new AbortController().signal)).edition).toBe('local');
  const request = fetch.mock.calls[0]![0];
  expect(new URL(request.url).pathname).toBe('/auth/product-access');
  expect(request.cache).toBe('no-store');
  expect(request.headers.has('x-crystal-csrf')).toBe(true);
  fetch.mockResolvedValueOnce(
    Response.json({
      schemaVersion: 1,
      userId: 'another-account',
      edition: 'full',
      revision: '3',
    }),
  );
  await expect(api.read(new AbortController().signal)).rejects.toThrow(
    'another account',
  );
});
it('does not invent a full grant for an old, denied, or malformed server response', async () => {
  for (const response of [
    new Response(null, { status: 404 }),
    new Response(null, { status: 403 }),
    Response.json({ edition: 'full' }),
  ]) {
    const api = createProductAccessApi(signedInProductAuth().session, {
      baseUrl: 'https://api.example.test',
      fetch: async () => response,
    });
    await expect(api.read(new AbortController().signal)).rejects.toThrow();
  }
});
