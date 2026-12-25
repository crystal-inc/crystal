import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DownloadPage from '../../../src/app/[locale]/download/page';
import { FALLBACK_RELEASE } from '../../../src/server/downloads/current-stable-release';

const visitor = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => visitor.headers }));

const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const LINUX =
  'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';

async function open(userAgent: string, view?: string) {
  visitor.headers = new Headers({ 'user-agent': userAgent });
  return render(
    await DownloadPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve(view ? { for: view } : {}),
    }),
  );
}
const title = () => screen.getByRole('heading', { level: 1 }).textContent;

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

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectFallbackLinks() {
  expect(
    screen.getByRole('link', { name: /Apple Silicon/ }).getAttribute('href'),
  ).toBe(FALLBACK_RELEASE.appleSilicon);
  expect(screen.getByRole('link', { name: /Intel/ }).getAttribute('href')).toBe(
    FALLBACK_RELEASE.intel,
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
    await open(MAC);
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
    await open(MAC);
    expectFallbackLinks();
  });

  it.each([
    [WINDOWS, undefined, 'Crystal for Windows.'],
    [LINUX, undefined, 'Crystal for Linux.'],
    [WINDOWS, 'waitlist', 'Crystal for Windows.'],
    [MAC, 'waitlist', 'Crystal for Windows and Linux.'],
    [ANDROID, 'waitlist', 'Crystal for Windows and Linux.'],
  ])('is the waitlist for %s asking for %s', async (agent, view, heading) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', fetchMock);
    const { container } = await open(agent, view);
    expect(title()).toBe(heading);
    expect(
      screen.getByRole('button', { name: 'Join the waitlist' }),
    ).toBeTruthy();
    const page = within(
      container.querySelector('.download-page') as HTMLElement,
    );
    expect(
      page.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual(['/download?for=mac']);
    // The same Dock as the Mac's, and no word about bugs.
    expect(container.querySelectorAll('.download-page img')).toHaveLength(5);
    expect(page.queryByText(/bug/)).toBeNull();
  });

  it.each([
    [MAC, undefined],
    [ANDROID, undefined],
    ['', undefined],
    [WINDOWS, 'mac'],
    [MAC, 'something'],
  ])('is the Mac download for %s asking for %s', async (agent, view) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(stable)));
    await open(agent, view);
    expect(title()).toBe('Download Crystal.');
    expect(
      screen
        .getByRole('link', { name: 'Join the waitlist' })
        .getAttribute('href'),
    ).toBe('/download?for=waitlist');
  });
});
