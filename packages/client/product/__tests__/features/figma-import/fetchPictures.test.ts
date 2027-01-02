import { expect, it, vi } from 'vitest';
import { IMPORT_ARCHIVE_LIMITS } from '@repo/shared';
import { fetchPictures } from '@/features/figma-import/fetchPictures';

it('ends every other read once the pictures are over the limit', async () => {
  const big = new Blob(['x']);
  Object.defineProperty(big, 'size', {
    value: IMPORT_ARCHIVE_LIMITS.maxTotalExpandedBytes + 1,
  });
  const ended = vi.fn();
  const pictures = new Map<string, Blob>();
  await expect(
    fetchPictures(['slow', 'big'], pictures, {
      read: (name, signal) =>
        name === 'big'
          ? Promise.resolve(big)
          : new Promise((resolve) =>
              signal.addEventListener('abort', () => {
                ended();
                resolve(null);
              }),
            ),
      tooLarge: 'figma-copy-too-large',
      signal: new AbortController().signal,
    }),
  ).rejects.toMatchObject({
    code: 'figma-copy-too-large',
    failure: 'too-large',
  });
  expect(ended).toHaveBeenCalledOnce();
  expect(pictures.size).toBe(0);
});
