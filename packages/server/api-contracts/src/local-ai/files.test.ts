import { expect, it } from 'vitest';
import { LocalFilePreviewSchema } from './files';

const directory = {
  deviceId: 'device',
  path: '/context',
  name: 'context',
  mediaType: 'inode/directory',
  byteLength: 0,
  modifiedAt: 1,
};
const token = '00000000-0000-4000-8000-000000000000';
it('accepts directory metadata without preview or open authority', () => {
  expect(
    LocalFilePreviewSchema.safeParse({
      file: directory,
      canOpenExternally: false,
    }).success,
  ).toBe(true);
  expect(
    LocalFilePreviewSchema.safeParse({ file: directory, token }).success,
  ).toBe(false);
  expect(
    LocalFilePreviewSchema.safeParse({
      file: directory,
      canOpenExternally: true,
    }).success,
  ).toBe(false);
});
it('requires a preview token for regular files and preserves their open permission', () => {
  const file = { ...directory, mediaType: 'text/plain' };
  expect(LocalFilePreviewSchema.safeParse({ file }).success).toBe(false);
  expect(
    LocalFilePreviewSchema.safeParse({ file, token, canOpenExternally: true })
      .success,
  ).toBe(true);
});
