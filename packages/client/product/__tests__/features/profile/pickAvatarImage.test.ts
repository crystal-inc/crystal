import { expect, it } from 'vitest';
import { pickAvatarImage } from '@/features/profile/avatar/pickAvatarImage';
import type { FileHost } from '@/platform/ClientHost';

function files(file: File | null): FileHost {
  return {
    async pickFiles() {
      return file
        ? {
            status: 'selected',
            files: [
              {
                name: file.name,
                size: file.size,
                mediaType: file.type,
                async toFile() {
                  return file;
                },
              },
            ],
          }
        : { status: 'cancelled' };
    },
    async save() {
      return 'cancelled';
    },
  };
}
it('returns selected supported source, preserves picker cancellation and rejects oversize or unsupported files', async () => {
  const signal = new AbortController().signal;
  const file = new File(['bytes'], 'photo.png', { type: 'image/png' });
  expect(await pickAvatarImage(files(file), signal)).toBe(file);
  expect(await pickAvatarImage(files(null), signal)).toBeNull();
  await expect(
    pickAvatarImage(
      files(new File(['<svg/>'], 'image.svg', { type: 'image/svg+xml' })),
      signal,
    ),
  ).rejects.toThrow();
  await expect(
    pickAvatarImage(
      files(
        new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'photo.png', {
          type: 'image/png',
        }),
      ),
      signal,
    ),
  ).rejects.toThrow();
});
it('discards a picker result if cancelled while waiting', async () => {
  const controller = new AbortController();
  let resolve: (
    value: Awaited<ReturnType<FileHost['pickFiles']>>,
  ) => void = () => {};
  const host: FileHost = {
    ...files(null),
    pickFiles: () =>
      new Promise((r) => {
        resolve = r;
      }),
  };
  const pending = pickAvatarImage(host, controller.signal);
  controller.abort();
  resolve({ status: 'cancelled' });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});
