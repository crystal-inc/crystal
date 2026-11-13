import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MacDownloadOptions } from '../mac-download-options';

const release = {
  appleSilicon: '/arm.dmg',
  intel: '/intel.dmg',
  version: '1.0.1',
};
const macUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

afterEach(() => {
  cleanup();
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
      const link = await screen.findByRole('link', {
        name: 'Download for ' + chip,
      });
      expect(link.getAttribute('href')).toBe(href);
      expect(getHighEntropyValues).toHaveBeenCalledWith(['architecture']);
      const disclosure = screen.getByText('Other version').closest('details');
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
    expect(screen.queryByText(/open this page on your Mac/i)).toBeNull();
  });

  it('recognizes an iPad using a desktop user agent as a different device', async () => {
    vi.stubGlobal('navigator', { userAgent: macUserAgent, maxTouchPoints: 5 });
    render(<MacDownloadOptions {...release} />);
    expect(await screen.findByText(/open this page on your Mac/i)).toBeTruthy();
    expect(
      screen
        .getAllByRole('link')
        .every((link) => link.closest('details:not([open])')),
    ).toBe(true);
  });
});
