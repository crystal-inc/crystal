import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentStableRelease } from '../../../src/server/downloads/current-stable-release';

const fallback = {
  version: '1.0.8',
  appleSilicon:
    'https://github.com/crystal-inc/crystal-releases/releases/download/stable-50522932068/Crystal_1.0.8_darwin-aarch64.dmg',
  intel:
    'https://github.com/crystal-inc/crystal-releases/releases/download/stable-50522932068/Crystal_1.0.8_darwin-x86_64.dmg',
};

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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('currentStableRelease', () => {
  it.each([403, 404, 429, 500])(
    'returns pinned installers and logs HTTP %s with GitHub diagnostics',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          Response.json(
            { message: 'API rate limit exceeded' },
            {
              status,
              headers: {
                'x-github-request-id': 'github-request',
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': '1794680840',
              },
            },
          ),
        ),
      );

      expect(await currentStableRelease()).toEqual(fallback);
      expect(console.error).toHaveBeenCalledExactlyOnceWith({
        event: 'downloads.release-fallback',
        reason: 'http-error',
        fallbackVersion: '1.0.8',
        status,
        githubRequestId: 'github-request',
        rateLimitRemaining: '0',
        rateLimitReset: '1794680840',
      });
    },
  );

  it.each([
    new TypeError('Network unavailable'),
    new DOMException('Timed out', 'TimeoutError'),
    new SyntaxError('Invalid JSON'),
  ])('returns pinned installers and logs a $name', async (error) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(error));

    expect(await currentStableRelease()).toEqual(fallback);
    expect(console.error).toHaveBeenCalledExactlyOnceWith({
      event: 'downloads.release-fallback',
      reason: 'request-failed',
      fallbackVersion: '1.0.8',
      errorName: error.name,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      error.message,
    );
  });

  it('uses the fallback when GitHub returns invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json')));
    expect(await currentStableRelease()).toEqual(fallback);
    expect(console.error).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'request-failed',
        errorName: 'SyntaxError',
      }),
    );
  });

  it('rejects incompatible installer pairs and unverified release metadata', async () => {
    const releases = [
      ['missing Intel asset', { ...stable, assets: [blob('aarch64')] }],
      ['nightly release', { ...stable, tag_name: 'nightly-50522932068' }],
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
    ] as const;
    for (const [label, invalid] of releases) {
      const fetchMock = vi.fn().mockResolvedValue(Response.json(invalid));
      vi.stubGlobal('fetch', fetchMock);
      expect(await currentStableRelease(), label).toEqual(fallback);
      expect(fetchMock, label).toHaveBeenCalledTimes(1);
    }
  });

  it('logs rejected release metadata without including the response payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ private: 'do not log this' })),
    );

    expect(await currentStableRelease()).toEqual(fallback);
    expect(console.error).toHaveBeenCalledExactlyOnceWith({
      event: 'downloads.release-fallback',
      reason: 'invalid-release',
      fallbackVersion: '1.0.8',
      status: 200,
      githubRequestId: null,
      rateLimitRemaining: null,
      rateLimitReset: null,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      'do not log this',
    );
  });
});
