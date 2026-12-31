import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  currentStableRelease,
  FALLBACK_RELEASE,
} from '../../../src/server/downloads/current-stable-release';

const fallback = FALLBACK_RELEASE;

const downloads =
  'https://github.com/crystal-inc/crystal-releases/releases/download';
const base = `${downloads}/stable-42543014888`;
const update = (arch: string, version = '1.0.1', from = base) => ({
  url: `${from}/Crystal_${version}_darwin-${arch}.app.tar.gz`,
  signature: 'signature',
  sha256: 'hash',
  size: 1,
});
const manifest = {
  schemaVersion: 1,
  version: '1.0.1',
  platforms: {
    'darwin-aarch64': update('aarch64'),
    'darwin-x86_64': update('x86_64'),
  },
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('currentStableRelease', () => {
  it('offers both installers of the release the update manifest names', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(manifest)));

    expect(await currentStableRelease()).toEqual({
      version: '1.0.1',
      appleSilicon: `${base}/Crystal_1.0.1_darwin-aarch64.dmg`,
      intel: `${base}/Crystal_1.0.1_darwin-x86_64.dmg`,
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('never asks the GitHub API, whose limit the Worker shares with others', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(manifest));
    vi.stubGlobal('fetch', fetchMock);

    await currentStableRelease();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(fetchMock.mock.calls[0]![0]).host).toBe('github.com');
  });

  it.each([403, 404, 429, 500])(
    'returns pinned installers and logs HTTP %s with GitHub diagnostics',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response('Too many requests', {
            status,
            headers: {
              'x-github-request-id': 'github-request',
              'retry-after': '60',
            },
          }),
        ),
      );

      expect(await currentStableRelease()).toEqual(fallback);
      expect(console.error).toHaveBeenCalledExactlyOnceWith({
        event: 'downloads.release-fallback',
        reason: 'http-error',
        fallbackVersion: fallback.version,
        status,
        githubRequestId: 'github-request',
        retryAfter: '60',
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
      fallbackVersion: fallback.version,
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

  it('rejects a manifest that does not name one stable release for both chips', async () => {
    const withIntel = (intel: unknown) => ({
      ...manifest,
      platforms: { ...manifest.platforms, 'darwin-x86_64': intel },
    });
    const releases = [
      ['missing Intel build', withIntel(undefined)],
      [
        'nightly release',
        {
          ...manifest,
          platforms: {
            'darwin-aarch64': update(
              'aarch64',
              '1.0.1',
              `${downloads}/nightly-1`,
            ),
            'darwin-x86_64': update(
              'x86_64',
              '1.0.1',
              `${downloads}/nightly-1`,
            ),
          },
        },
      ],
      [
        'another host',
        withIntel(update('x86_64', '1.0.1', 'https://example.com')),
      ],
      [
        'another release',
        withIntel(update('x86_64', '1.0.1', `${downloads}/stable-1`)),
      ],
      ['another version', withIntel(update('x86_64', '1.0.2'))],
      ['another chip', withIntel(update('aarch64'))],
      ['a version that is not one', { ...manifest, version: '../1.0.1' }],
    ] as const;
    for (const [label, invalid] of releases) {
      const fetchMock = vi.fn().mockResolvedValue(Response.json(invalid));
      vi.stubGlobal('fetch', fetchMock);
      expect(await currentStableRelease(), label).toEqual(fallback);
      expect(fetchMock, label).toHaveBeenCalledTimes(1);
    }
  });

  it('logs a rejected manifest without including the response payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ private: 'do not log this' })),
    );

    expect(await currentStableRelease()).toEqual(fallback);
    expect(console.error).toHaveBeenCalledExactlyOnceWith({
      event: 'downloads.release-fallback',
      reason: 'invalid-release',
      fallbackVersion: fallback.version,
      status: 200,
      githubRequestId: null,
      retryAfter: null,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      'do not log this',
    );
  });
});
