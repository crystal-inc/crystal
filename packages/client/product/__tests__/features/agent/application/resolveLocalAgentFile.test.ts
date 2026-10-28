import { expect, it, vi } from 'vitest';
import { resolveLocalAgentFile } from '@/features/agent/application/resolveLocalAgentFile';
const file = {
  deviceId: 'mac',
  path: '/owned/output image.png',
  name: 'output image.png',
  mediaType: 'image/png',
  byteLength: 10,
  modifiedAt: 1,
  previewUrl: 'crystal-file://localhost/token',
};
it('tries the exact native path before decoding a Markdown destination', async () => {
  const localFile = vi.fn(async (request: { path: string }) =>
    request.path === file.path ? file : null,
  );
  expect(
    await resolveLocalAgentFile(
      { deviceId: async () => 'mac', localFile },
      'document',
      { deviceId: 'mac', path: '/owned/output%20image.png' },
    ),
  ).toEqual(file);
  expect(localFile.mock.calls.map(([request]) => request.path)).toEqual([
    '/owned/output%20image.png',
    '/owned/output image.png',
  ]);
});
it('preserves a literal percent-encoded filename when that exact file exists', async () => {
  const literal = { ...file, path: '/owned/output%20image.png' };
  const localFile = vi.fn(async () => literal);
  expect(
    await resolveLocalAgentFile(
      { deviceId: async () => 'mac', localFile },
      'document',
      { deviceId: 'mac', path: literal.path },
    ),
  ).toEqual(literal);
  expect(localFile).toHaveBeenCalledOnce();
});
it('silently omits deleted files and never grants preview access on a different device', async () => {
  const localFile = vi.fn(async () => null);
  expect(
    await resolveLocalAgentFile(
      { deviceId: async () => 'other', localFile },
      'document',
      { deviceId: 'mac', path: file.path },
    ),
  ).toBeNull();
  expect(localFile).not.toHaveBeenCalled();
  expect(
    await resolveLocalAgentFile(
      { deviceId: async () => 'mac', localFile },
      'document',
      { deviceId: 'mac', path: file.path },
    ),
  ).toBeNull();
});
