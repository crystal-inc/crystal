import { expect, it } from 'vitest';
import { readNativeDownloads } from '@/features/product-access/nativeDownloads';
it('offers only explicit HTTPS macOS installers from the published update manifest', () => {
  expect(
    readNativeDownloads({
      platforms: {
        'darwin-aarch64': {
          installerUrl: 'https://updates.example.test/Crystal.dmg',
        },
        'darwin-x86_64': { installerUrl: 'javascript:alert(1)' },
        'windows-x86_64': {
          installerUrl: 'https://updates.example.test/windows.exe',
        },
      },
    }),
  ).toEqual([
    {
      architecture: 'aarch64',
      label: 'Mac with Apple silicon',
      url: 'https://updates.example.test/Crystal.dmg',
    },
  ]);
  expect(
    readNativeDownloads({
      platforms: {
        'darwin-aarch64': {
          url: 'https://updates.example.test/updater.tar.gz',
        },
      },
    }),
  ).toEqual([]);
  expect(readNativeDownloads(null)).toEqual([]);
});
