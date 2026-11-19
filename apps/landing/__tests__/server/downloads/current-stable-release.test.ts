import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentStableRelease } from '../../../src/server/downloads/current-stable-release';

const fallback = {
  version: '2.0.0',
  appleSilicon:
    'https://github.com/crystal-inc/crystal-releases/releases/download/stable-43615095565/Crystal_2.0.0_darwin-aarch64.dmg',
  intel:
    'https://github.com/crystal-inc/crystal-releases/releases/download/stable-43615095565/Crystal_2.0.0_darwin-x86_64.dmg',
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
        fallbackVersion: '2.0.0',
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
      fallbackVersion: '2.0.0',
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

  it('logs rejected release metadata without including the response payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ private: 'do not log this' })),
    );

    expect(await currentStableRelease()).toEqual(fallback);
    expect(console.error).toHaveBeenCalledExactlyOnceWith({
      event: 'downloads.release-fallback',
      reason: 'invalid-release',
      fallbackVersion: '2.0.0',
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
