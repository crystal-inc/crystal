import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentStableRelease } from '../../../src/server/downloads/current-stable-release';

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
  channel: 'stable',
  releaseTag: 'stable-42543014888',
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

  it('uses the uncached Stable API and stops offering a withdrawn build immediately', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(manifest))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await currentStableRelease()).not.toBeNull();
    expect(await currentStableRelease()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://api.crystal.design/app-updates/manifest',
      expect.objectContaining({ cache: 'no-store', redirect: 'error' }),
    );
    expect(console.error).not.toHaveBeenCalled();
  });

  it('follows a rollback to a lower version on both architectures', async () => {
    const old = `${downloads}/stable-1`;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(manifest))
      .mockResolvedValueOnce(
        Response.json({
          version: '1.0.0',
          platforms: {
            'darwin-aarch64': update('aarch64', '1.0.0', old),
            'darwin-x86_64': update('x86_64', '1.0.0', old),
          },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    expect((await currentStableRelease())?.version).toBe('1.0.1');
    expect(await currentStableRelease()).toEqual({
      version: '1.0.0',
      appleSilicon: `${old}/Crystal_1.0.0_darwin-aarch64.dmg`,
      intel: `${old}/Crystal_1.0.0_darwin-x86_64.dmg`,
    });
  });

  it.each([206, 302, 403, 404, 429, 500])(
    'withholds both installers and logs HTTP %s',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response('Too many requests', {
            status,
            headers: {
              'retry-after': '60',
            },
          }),
        ),
      );

      expect(await currentStableRelease()).toBeNull();
      expect(console.error).toHaveBeenCalledExactlyOnceWith({
        event: 'downloads.release-unavailable',
        reason: 'http-error',
        status,
        retryAfter: '60',
      });
    },
  );

  it.each([
    new TypeError('Network unavailable'),
    new DOMException('Timed out', 'TimeoutError'),
    new SyntaxError('Invalid JSON'),
  ])('withholds both installers and logs a $name', async (error) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(error));

    expect(await currentStableRelease()).toBeNull();
    expect(console.error).toHaveBeenCalledExactlyOnceWith({
      event: 'downloads.release-unavailable',
      reason: 'request-failed',
      errorName: error.name,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      error.message,
    );
  });

  it('withholds installers when the API returns invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json')));
    expect(await currentStableRelease()).toBeNull();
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
      ['wrong channel', { ...manifest, channel: 'nightly' }],
      ['contradictory release tag', { ...manifest, releaseTag: 'stable-1' }],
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
      expect(await currentStableRelease(), label).toBeNull();
      expect(fetchMock, label).toHaveBeenCalledTimes(1);
    }
  });

  it('logs a rejected manifest without including the response payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ private: 'do not log this' })),
    );

    expect(await currentStableRelease()).toBeNull();
    expect(console.error).toHaveBeenCalledExactlyOnceWith({
      event: 'downloads.release-unavailable',
      reason: 'invalid-release',
      status: 200,
      retryAfter: null,
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      'do not log this',
    );
  });
});
