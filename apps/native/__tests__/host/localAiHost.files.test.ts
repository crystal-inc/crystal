import { expect, it, vi } from 'vitest';
import { createNativeLocalAiHost } from '../../src/host/localAiHost';
vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (token: string, protocol: string) =>
    `${protocol}://localhost/${token}`,
}));
const file = {
  deviceId: 'mac',
  path: '/Users/test/movie.mp4',
  name: 'movie.mp4',
  mediaType: 'video/mp4',
  byteLength: 500_000_000,
  modifiedAt: 123,
};
const preview = {
  file,
  token: '00000000-0000-4000-8000-000000000001',
  canOpenExternally: true,
};
it('returns an opaque revocable preview URL, never a global asset path', async () => {
  const invoke = vi.fn(async () => preview);
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  const result = await host.localFile?.({
    action: 'resolve',
    workspaceId: 'd',
    path: file.path,
  });
  expect(result).toEqual({
    ...file,
    canOpenExternally: true,
    previewUrl: `crystal-file://localhost/${preview.token}?mtime=123`,
    posterUrl: `crystal-file://localhost/${preview.token}/poster?mtime=123`,
  });
  expect(invoke).toHaveBeenCalledWith('local_ai_file', {
    request: { action: 'resolve', workspaceId: 'd', path: file.path },
  });
});
it('hides missing originals and rejects results from a retired principal', async () => {
  let complete!: (value: typeof preview) => void;
  let pending = false;
  const invoke = vi.fn(
    async (command: string): Promise<unknown> =>
      command !== 'local_ai_file'
        ? null
        : pending
          ? new Promise((resolve) => {
              complete = resolve;
            })
          : null,
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await host.bindPrincipal('alice');
  expect(
    await host.localFile?.({
      action: 'resolve',
      workspaceId: 'd',
      path: file.path,
    }),
  ).toBeNull();
  pending = true;
  const result = host.localFile?.({
    action: 'resolve',
    workspaceId: 'd',
    path: file.path,
  });
  await host.bindPrincipal('bob');
  complete(preview);
  await expect(result).rejects.toThrow();
});
