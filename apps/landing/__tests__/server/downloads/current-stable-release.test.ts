import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  currentStableRelease,
  FALLBACK_RELEASE,
} from '../../../src/server/downloads/current-stable-release';

const API = 'https://api.crystal.design/app-updates/manifest';
const CHANNEL =
  'https://raw.githubusercontent.com/crystal-inc/crystal-releases/main/channels/stable.json';

function manifest(version = '1.0.1', releaseTag = 'stable-42543014888') {
  const updater = (arch: string) => ({
    url: `https://github.com/crystal-inc/crystal-releases/releases/download/${releaseTag}/Crystal_${version}_darwin-${arch}.app.tar.gz`,
    signature: 'signature',
  });
  return {
    version,
    installationPolicy: { kind: 'automatic' },
    platforms: {
      'darwin-aarch64': updater('aarch64'),
      'darwin-x86_64': updater('x86_64'),
    },
    schemaVersion: 1,
    channel: 'stable',
    buildId: releaseTag.replace(/^\w+-/, ''),
    releaseTag,
  };
}

function installers(version = '1.0.1', releaseTag = 'stable-42543014888') {
  const base = `https://github.com/crystal-inc/crystal-releases/releases/download/${releaseTag}/Crystal_${version}_darwin`;
  return {
    version,
    appleSilicon: `${base}-aarch64.dmg`,
    intel: `${base}-x86_64.dmg`,
  };
}

/** Each source answers with its response, or fails with its error. */
function stubSources(sources: { api: unknown; channel?: unknown }) {
  const fetchMock = vi.fn(async (url: string) => {
    const answer = url === API ? sources.api : sources.channel;
    if (answer instanceof Response) return answer;
    throw answer;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('currentStableRelease', () => {
  it('offers the installers of the release the API publishes', async () => {
    const fetchMock = stubSources({ api: Response.json(manifest()) });

    expect(await currentStableRelease()).toEqual(installers());
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      API,
      expect.objectContaining({
        cf: {
          cacheEverything: true,
          cacheTtlByStatus: { '200': 120, '201-599': -1 },
        },
      }),
    );
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([
    ['has no release', () => new Response(null, { status: 204 })],
    ['is down', () => Response.json({}, { status: 503 })],
    ['is unreachable', () => new TypeError('Network unavailable')],
    ['times out', () => new DOMException('Timed out', 'TimeoutError')],
    ['answers with invalid JSON', () => new Response('not json')],
  ])('reads the channel file when the API %s', async (_label, api) => {
    const fetchMock = stubSources({
      api: api(),
      channel: Response.json(manifest('1.0.2', 'stable-42543014999')),
    });

    expect(await currentStableRelease()).toEqual(
      installers('1.0.2', 'stable-42543014999'),
    );
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([API, CHANNEL]);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        event: 'downloads.release-source-failed',
        source: 'api',
      }),
    );
  });

  it('returns the pinned installers and logs why each source failed', async () => {
    stubSources({
      api: Response.json({ error: 'do not log this' }, { status: 500 }),
      channel: new TypeError('do not log this'),
    });

    expect(await currentStableRelease()).toEqual(FALLBACK_RELEASE);
    expect(vi.mocked(console.error).mock.calls).toEqual([
      [
        {
          event: 'downloads.release-source-failed',
          source: 'api',
          reason: 'http-error',
          status: 500,
        },
      ],
      [
        {
          event: 'downloads.release-source-failed',
          source: 'channel',
          reason: 'request-failed',
          errorName: 'TypeError',
        },
      ],
      [
        {
          event: 'downloads.release-fallback',
          fallbackVersion: FALLBACK_RELEASE.version,
        },
      ],
    ]);
  });

  const { 'darwin-aarch64': appleSilicon, 'darwin-x86_64': intel } =
    manifest().platforms;
  it.each([
    ['another channel', { ...manifest(), channel: 'nightly' }],
    ['a nightly release', manifest('1.0.1', 'nightly-42543014888')],
    ['a prerelease version', manifest('1.0.1-beta.1')],
    [
      'a missing Intel build',
      { ...manifest(), platforms: { 'darwin-aarch64': appleSilicon } },
    ],
    [
      'a build from another address',
      {
        ...manifest(),
        platforms: {
          'darwin-aarch64': appleSilicon,
          'darwin-x86_64': { url: 'https://example.com/file.app.tar.gz' },
        },
      },
    ],
    [
      'builds of different versions',
      {
        ...manifest(),
        platforms: {
          'darwin-aarch64': manifest('1.0.2').platforms['darwin-aarch64'],
          'darwin-x86_64': intel,
        },
      },
    ],
  ])('rejects a manifest with %s', async (_label, invalid) => {
    stubSources({
      api: Response.json(invalid),
      channel: Response.json(invalid),
    });

    expect(await currentStableRelease()).toEqual(FALLBACK_RELEASE);
    expect(console.error).toHaveBeenCalledWith({
      event: 'downloads.release-source-failed',
      source: 'api',
      reason: 'invalid-release',
      status: 200,
    });
  });
});
