import { z } from 'zod';

const REPOSITORY = 'crystal-inc/crystal-releases';
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download`;
// The update manifest of the release GitHub marks as latest. It is a file, not
// the GitHub API: the API allows 60 anonymous requests an hour per address, and
// a Worker shares its address with others who use them up.
const LATEST_MANIFEST_URL = `https://github.com/${REPOSITORY}/releases/latest/download/latest.json`;

const updateSchema = z.object({ url: z.string() });
const manifestSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  platforms: z.object({
    'darwin-aarch64': updateSchema,
    'darwin-x86_64': updateSchema,
  }),
});

type StableRelease = {
  readonly version: string;
  readonly appleSilicon: string;
  readonly intel: string;
};

// Pin both chips to one published release so a failed lookup still allows installs.
export const FALLBACK_RELEASE: StableRelease = {
  version: '1.0.17',
  appleSilicon: `${DOWNLOADS}/stable-52939225211/Crystal_1.0.17_darwin-aarch64.dmg`,
  intel: `${DOWNLOADS}/stable-52939225211/Crystal_1.0.17_darwin-x86_64.dmg`,
};

/**
 * The installers beside the updates a manifest names. Every release publishes
 * both under one tag, `Crystal_<version>_darwin-<arch>` with either ending.
 */
function getInstallers(value: unknown): StableRelease | null {
  const manifest = manifestSchema.safeParse(value);
  if (!manifest.success) return null;

  const { version, platforms } = manifest.data;
  const tag = /\/(stable-\d+)\/[^/]+$/.exec(
    platforms['darwin-aarch64'].url,
  )?.[1];
  if (!tag) return null;
  const file = (arch: 'aarch64' | 'x86_64', ending: string) =>
    `${DOWNLOADS}/${tag}/Crystal_${version}_darwin-${arch}.${ending}`;
  if (
    platforms['darwin-aarch64'].url !== file('aarch64', 'app.tar.gz') ||
    platforms['darwin-x86_64'].url !== file('x86_64', 'app.tar.gz')
  )
    return null;

  return {
    version,
    appleSilicon: file('aarch64', 'dmg'),
    intel: file('x86_64', 'dmg'),
  };
}

export async function currentStableRelease(): Promise<StableRelease> {
  const options = {
    headers: { 'user-agent': 'crystal-landing' },
    // The address redirects to the release's own file, so redirects are kept too.
    cf: {
      cacheEverything: true,
      cacheTtlByStatus: { '200-399': 120, '400-599': -1 },
    },
    signal: AbortSignal.timeout(5000),
  };
  try {
    const response = await fetch(LATEST_MANIFEST_URL, options);
    const release = response.ok ? getInstallers(await response.json()) : null;
    if (release) return release;

    console.error({
      event: 'downloads.release-fallback',
      reason: response.ok ? 'invalid-release' : 'http-error',
      fallbackVersion: FALLBACK_RELEASE.version,
      status: response.status,
      githubRequestId:
        response.headers.get('x-github-request-id')?.slice(0, 128) ?? null,
      retryAfter: response.headers.get('retry-after')?.slice(0, 32) ?? null,
    });
  } catch (error) {
    console.error({
      event: 'downloads.release-fallback',
      reason: 'request-failed',
      fallbackVersion: FALLBACK_RELEASE.version,
      errorName:
        error instanceof Error || error instanceof DOMException
          ? error.name.slice(0, 80)
          : 'UnknownError',
    });
  }
  return FALLBACK_RELEASE;
}
