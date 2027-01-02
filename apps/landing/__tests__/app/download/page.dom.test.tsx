import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DownloadPage from '../../../src/app/[locale]/download/page';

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
const file = (arch: string, ending: string) =>
  `${base}/Crystal_1.0.1_darwin-${arch}.${ending}`;
const stable = {
  version: '1.0.1',
  platforms: {
    'darwin-aarch64': { url: file('aarch64', 'app.tar.gz') },
    'darwin-x86_64': { url: file('x86_64', 'app.tar.gz') },
  },
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DownloadPage', () => {
  it('links both Mac chips to the current stable release installers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(stable));
    vi.stubGlobal('fetch', fetchMock);
    await open(MAC);
    expect(
      screen.getByRole('link', { name: /Apple Silicon/ }).getAttribute('href'),
    ).toBe(file('aarch64', 'dmg'));
    expect(
      screen.getByRole('link', { name: /Intel/ }).getAttribute('href'),
    ).toBe(file('x86_64', 'dmg'));
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.crystal.design/app-updates/manifest',
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(console.error).not.toHaveBeenCalled();
  });

  it('removes both installers during an outage and restores only the rollback on retry', async () => {
    const rollback = (arch: string, ending: string) =>
      `https://github.com/crystal-inc/crystal-releases/releases/download/stable-1/Crystal_1.0.0_darwin-${arch}.${ending}`;
    const manifest = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(Response.json(stable))
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockResolvedValueOnce(
        Response.json({
          version: '1.0.0',
          platforms: {
            'darwin-aarch64': { url: rollback('aarch64', 'app.tar.gz') },
            'darwin-x86_64': { url: rollback('x86_64', 'app.tar.gz') },
          },
        }),
      );
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/download-events')
        return new Response(null, { status: 204 });
      return manifest();
    });
    vi.stubGlobal('fetch', fetchMock);
    const view = await open(MAC);
    const installers = () =>
      Array.from(view.container.querySelectorAll('a[href$=".dmg"]'), (link) =>
        link.getAttribute('href'),
      ).sort();
    expect(installers()).toEqual([
      file('aarch64', 'dmg'),
      file('x86_64', 'dmg'),
    ]);
    const reload = async () =>
      view.rerender(
        await DownloadPage({
          params: Promise.resolve({ locale: 'en' }),
          searchParams: Promise.resolve({}),
        }),
      );
    await reload();
    expect(installers()).toEqual([]);
    expect(screen.getByRole('link', { name: 'Try again' })).toBeTruthy();
    await reload();
    expect(installers()).toEqual([
      rollback('aarch64', 'dmg'),
      rollback('x86_64', 'dmg'),
    ]);
    expect(manifest).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContainEqual(
      expect.stringContaining('github.com'),
    );
  });

  it.each([204, 403, 503, 200])(
    'shows retry without stale Mac installers for an empty HTTP %s response',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(null, { status })),
      );
      const { container } = await open(MAC);
      expect(container.querySelector('a[href$=".dmg"]')).toBeNull();
      expect(
        screen.getByText('The Mac installers are temporarily unavailable.'),
      ).toBeTruthy();
      expect(
        screen.getByRole('link', { name: 'Try again' }).getAttribute('href'),
      ).toBe('/download');
      expect(
        screen.getByRole('link', { name: 'Join the waitlist' }),
      ).toBeTruthy();
    },
  );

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
    expect(fetchMock).not.toHaveBeenCalledWith(
      'https://api.crystal.design/app-updates/manifest',
      expect.anything(),
    );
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
