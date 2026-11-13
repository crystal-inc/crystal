import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DownloadPage from '../../../src/app/download/page';

const base =
  'https://github.com/crystal-inc/crystal-releases/releases/download/stable-42543014888';
const blob = (arch: string) => ({
  name: `Crystal_1.0.1_darwin-${arch}.dmg`,
  state: 'uploaded',
  browser_download_url: `${base}/Crystal_1.0.1_darwin-${arch}.dmg`,
});
const stable = {
  tag_name: 'stable-42543014888',
  draft: false,
  prerelease: false,
  assets: [blob('aarch64'), blob('x86_64')],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DownloadPage', () => {
  it('links both Mac chips to the current stable release installers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(stable));
    vi.stubGlobal('fetch', fetchMock);
    render(await DownloadPage());
    expect(
      screen.getByRole('link', { name: /Apple Silicon/ }).getAttribute('href'),
    ).toBe(blob('aarch64').browser_download_url);
    expect(
      screen.getByRole('link', { name: /Intel/ }).getAttribute('href'),
    ).toBe(blob('x86_64').browser_download_url);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/crystal-inc/crystal-releases/releases/latest',
      expect.objectContaining({
        cf: expect.objectContaining({ cacheEverything: true }),
      }),
    );
  });

  it.each([
    ['missing Intel asset', { ...stable, assets: [blob('aarch64')] }],
    ['nightly release', { ...stable, tag_name: 'nightly-42543014888' }],
    ['prerelease', { ...stable, prerelease: true }],
    [
      'unverified URL',
      {
        ...stable,
        assets: [
          blob('aarch64'),
          {
            ...blob('x86_64'),
            browser_download_url: 'https://example.com/file.dmg',
          },
        ],
      },
    ],
    [
      'mismatched version',
      {
        ...stable,
        assets: [
          blob('aarch64'),
          {
            ...blob('x86_64'),
            name: 'Crystal_1.0.2_darwin-x86_64.dmg',
            browser_download_url: `${base}/Crystal_1.0.2_darwin-x86_64.dmg`,
          },
        ],
      },
    ],
  ])('shows a retry for %s', async (_label, release) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(release)));
    render(await DownloadPage());
    expect(
      screen.queryByRole('link', { name: /Apple Silicon|Intel/ }),
    ).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Try again' }).getAttribute('href'),
    ).toBe('/download');
  });
});
