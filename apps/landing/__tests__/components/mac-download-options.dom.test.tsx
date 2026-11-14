import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MacDownloadOptions } from '../../src/components/mac-download-options';

const release = {
  appleSilicon: '/arm.dmg',
  intel: '/intel.dmg',
};
const macUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

describe('MacDownloadOptions', () => {
  it.each([
    ['arm', 'Apple Silicon', '/arm.dmg', 'Intel'],
    ['x86', 'Intel', '/intel.dmg', 'Apple Silicon'],
  ])(
    'recommends the installer matching %s',
    async (architecture, chip, href, other) => {
      const getHighEntropyValues = vi.fn().mockResolvedValue({ architecture });
      vi.stubGlobal('navigator', {
        userAgent: macUserAgent,
        userAgentData: { platform: 'macOS', getHighEntropyValues },
        maxTouchPoints: 0,
      });
      render(<MacDownloadOptions {...release} />);
      const disclosure = (await screen.findByText('Other version')).closest(
        'details',
      );
      const link = screen.getByRole('link', {
        name: `Download for ${chip}`,
      });
      expect(link.getAttribute('href')).toBe(href);
      expect(link.closest('details')).toBeNull();
      expect(getHighEntropyValues).toHaveBeenCalledWith(['architecture']);
      expect(disclosure?.open).toBe(false);
      expect(
        screen
          .getByRole('link', { name: 'Download for ' + other })
          .closest('details'),
      ).toBe(disclosure);
      disclosure!.open = true;
      expect(
        screen.getByRole('link', { name: 'Download for ' + other }),
      ).toBeTruthy();
    },
  );

  it('offers both links under a chooser when Safari leaves the Mac chip unknown', async () => {
    vi.stubGlobal('navigator', { userAgent: macUserAgent, maxTouchPoints: 0 });
    render(<MacDownloadOptions {...release} />);
    const disclosure = screen
      .getByText('Choose your Mac version')
      .closest('details');
    expect(disclosure?.open).toBe(false);
    expect(
      screen
        .getAllByRole('link')
        .every((link) => link.closest('details:not([open])')),
    ).toBe(true);
    disclosure!.open = true;
    expect(
      screen.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual(['/arm.dmg', '/intel.dmg']);
    expect(screen.queryByText('Only macOS is supported')).toBeNull();
  });

  it.each([
    [
      'Windows',
      {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        userAgentData: { platform: 'Windows' },
        maxTouchPoints: 0,
      },
    ],
    [
      'iPad with a desktop user agent',
      { userAgent: macUserAgent, maxTouchPoints: 5 },
    ],
  ])(
    'disables the primary action on %s and keeps both Mac installers available',
    async (_, navigator) => {
      vi.stubGlobal('navigator', navigator);
      const user = userEvent.setup();
      render(<MacDownloadOptions {...release} />);

      const primary = await screen.findByRole('button', {
        name: 'Only macOS is supported',
      });
      expect(primary).toHaveProperty('disabled', true);

      const otherVersion = screen.getByText('Other version');
      expect(otherVersion.closest('details')?.open).toBe(false);
      await user.click(otherVersion);
      expect(otherVersion.closest('details')?.open).toBe(true);
      expect(
        screen.getAllByRole('link').map((link) => link.getAttribute('href')),
      ).toEqual(['/arm.dmg', '/intel.dmg']);
    },
  );

  it('captures one pageview and both deliberate installer clicks without changing either link', async () => {
    const receipt = 'a'.repeat(64);
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    window.history.replaceState(null, '', `/download#${receipt}`);
    vi.stubGlobal('navigator', {
      userAgent: macUserAgent,
      userAgentData: {
        platform: 'macOS',
        getHighEntropyValues: async () => ({ architecture: 'arm' }),
      },
      maxTouchPoints: 0,
    });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();

    render(<MacDownloadOptions {...release} />);
    const otherVersion = await screen.findByText('Other version');
    const primary = screen.getByRole('link', {
      name: 'Download for Apple Silicon',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    visibility.mockReturnValue('visible');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    const capture = fetchMock.mock.calls.map(([url, options]) => {
      expect(url).toBe('/api/download-events');
      expect(options).toEqual(
        expect.objectContaining({
          method: 'POST',
          keepalive: true,
          credentials: 'omit',
        }),
      );
      return JSON.parse(String(options?.body));
    });
    expect(capture).toEqual([
      {
        event: 'download_page_viewed',
        pageId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    ]);
    const pageId = capture[0].pageId;

    expect(primary.getAttribute('href')).toBe('/arm.dmg');
    await user.click(primary);
    await user.click(otherVersion);
    const intel = screen.getByRole('link', { name: 'Download for Intel' });
    expect(intel.getAttribute('href')).toBe('/intel.dmg');
    await user.click(intel);
    expect(
      fetchMock.mock.calls
        .slice(1)
        .map(([, options]) => JSON.parse(String(options?.body))),
    ).toEqual([
      { event: 'download_clicked', pageId, architecture: 'aarch64', receipt },
      { event: 'download_clicked', pageId, architecture: 'x86_64', receipt },
    ]);
  });

  it('omits invalid fragments when downloading from the public page', async () => {
    window.history.replaceState(null, '', '/download#plain-fragment');
    vi.stubGlobal('navigator', { userAgent: macUserAgent, maxTouchPoints: 0 });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<MacDownloadOptions {...release} />);
    await user.click(screen.getByText('Choose your Mac version'));
    await user.click(screen.getByRole('link', { name: 'Download for Intel' }));
    expect(JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body))).toEqual({
      event: 'download_clicked',
      pageId: expect.any(String),
      architecture: 'x86_64',
    });
  });
});
