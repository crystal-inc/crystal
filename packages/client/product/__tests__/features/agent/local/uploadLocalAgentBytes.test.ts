import { expect, it, vi } from 'vitest';
import { createLocalAgentUpload } from '@/features/agent/local/uploadLocalAgentBytes';

const url =
  'http://local-agent/rpc/local-agent/uploads/12345678-1234-4234-8234-123456789abc';
const input = () => ({
  url,
  bytes: new Uint8Array([1, 2]),
  maxBodyBytes: 10485760,
  creationWithUpload: false,
  getAuthorization: vi.fn(),
});
it('puts bytes only through the captured helper without network credentials', async () => {
  const host = {
    fetch: vi.fn(
      async (_request: Request) => new Response(null, { status: 204 }),
    ),
  };
  const request = input();
  await createLocalAgentUpload(host)(request);
  const sent = host.fetch.mock.calls[0]![0] as Request;
  expect(sent.url).toBe(url);
  expect(sent.method).toBe('PUT');
  expect(new Uint8Array(await sent.arrayBuffer())).toEqual(request.bytes);
  expect(request.getAuthorization).not.toHaveBeenCalled();
});
it.each([
  'https://local-agent/rpc/local-agent/uploads/12345678-1234-4234-8234-123456789abc',
  'http://local-agent/rpc/local-agent/uploads/not-a-uuid',
  `${url}?session=other`,
  `${url}/extra`,
  url.replace('local-agent/', 'evil.test/'),
])('rejects a nonlocal or inexact grant %s before transport', async (url) => {
  const host = { fetch: vi.fn() };
  await expect(
    createLocalAgentUpload(host)({ ...input(), url }),
  ).rejects.toThrow();
  expect(host.fetch).not.toHaveBeenCalled();
});
it('bounds bytes and rejects cancellation and failed responses', async () => {
  const host = {
    fetch: vi.fn(async () => new Response(null, { status: 403 })),
  };
  await expect(
    createLocalAgentUpload(host)({ ...input(), maxBodyBytes: 1 }),
  ).rejects.toThrow();
  await expect(
    createLocalAgentUpload(host)({ ...input(), signal: AbortSignal.abort() }),
  ).rejects.toThrow();
  expect(host.fetch).not.toHaveBeenCalled();
  await expect(createLocalAgentUpload(host)(input())).rejects.toMatchObject({
    status: 403,
  });
});
