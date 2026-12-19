import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DownloadPage from '../../../src/app/[locale]/download/page';

const base =
  'https://github.com/crystal-inc/crystal-releases/releases/download/stable-50522932068';
const blob = (arch: string) => ({
  name: `Crystal_1.0.8_darwin-${arch}.dmg`,
  state: 'uploaded',
  browser_download_url: `${base}/Crystal_1.0.8_darwin-${arch}.dmg`,
});
const stable = {
  tag_name: 'stable-50522932068',
  draft: false,
  prerelease: false,
  assets: [blob('aarch64'), blob('x86_64')],
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectFallbackLinks() {
  const fallbackBase =
    'https://github.com/crystal-inc/crystal-releases/releases/download/stable-50522932068';
  expect(
    screen.getByRole('link', { name: /Apple Silicon/ }).getAttribute('href'),
  ).toBe(`${fallbackBase}/Crystal_1.0.8_darwin-aarch64.dmg`);
  expect(screen.getByRole('link', { name: /Intel/ }).getAttribute('href')).toBe(
    `${fallbackBase}/Crystal_1.0.8_darwin-x86_64.dmg`,
  );
  expect(screen.queryByRole('link', { name: 'Try again' })).toBeNull();
  expect(
    screen.queryByText('The Mac installers are temporarily unavailable.'),
  ).toBeNull();
}

describe('DownloadPage', () => {
  it('links both Mac chips to the current stable release installers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(stable));
    vi.stubGlobal('fetch', fetchMock);
    render(await DownloadPage({ params: Promise.resolve({ locale: 'en' }) }));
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
    expect(console.error).not.toHaveBeenCalled();
  });

  it('keeps both fallback installers available when GitHub rate limits the Worker', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({}, { status: 403 })),
    );
    render(await DownloadPage({ params: Promise.resolve({ locale: 'en' }) }));
    expectFallbackLinks();
  });
});
