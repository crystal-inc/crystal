import { z } from 'zod';

const REPOSITORY = 'crystal-inc/crystal-releases';
const LATEST_RELEASE_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const STABLE_TAG = /^stable-\d+$/;
const INSTALLER_NAME = /^Crystal_(\d+\.\d+\.\d+)_darwin-(aarch64|x86_64)\.dmg$/;

const releaseSchema = z.object({
  tag_name: z.string().regex(STABLE_TAG),
  draft: z.literal(false),
  prerelease: z.literal(false),
  assets: z.array(
    z.object({
      name: z.string(),
      state: z.string(),
      browser_download_url: z.string(),
    }),
  ),
});

type StableRelease = {
  readonly version: string;
  readonly appleSilicon: string;
  readonly intel: string;
};

// Pin both chips to one published release so API failures still allow installs.
export const FALLBACK_RELEASE: StableRelease = {
  version: '1.0.13',
  appleSilicon: `https://github.com/${REPOSITORY}/releases/download/stable-52083696265/Crystal_1.0.13_darwin-aarch64.dmg`,
  intel: `https://github.com/${REPOSITORY}/releases/download/stable-52083696265/Crystal_1.0.13_darwin-x86_64.dmg`,
};

function getInstallers(value: unknown): StableRelease | null {
  const release = releaseSchema.safeParse(value);
  if (!release.success) return null;

  const { assets, tag_name: tag } = release.data;
  const base = `https://github.com/${REPOSITORY}/releases/download/${tag}/`;
  const installers = assets.flatMap((asset) => {
    const match = INSTALLER_NAME.exec(asset.name);
    const url = `${base}${asset.name}`;
    if (
      !match ||
      asset.state !== 'uploaded' ||
      asset.browser_download_url !== url
    )
      return [];
    return [{ version: match[1], arch: match[2], url }];
  });
  if (installers.length !== 2) return null;

  const appleSilicon = installers.find((asset) => asset.arch === 'aarch64');
  const intel = installers.find((asset) => asset.arch === 'x86_64');
  if (!appleSilicon?.version || appleSilicon.version !== intel?.version)
    return null;

  return {
    version: appleSilicon.version,
    appleSilicon: appleSilicon.url,
    intel: intel.url,
  };
}

export async function currentStableRelease(): Promise<StableRelease> {
  const options = {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'crystal-landing',
    },
    cf: {
      cacheEverything: true,
      cacheTtlByStatus: { '200': 120, '300-599': -1 },
    },
    signal: AbortSignal.timeout(5000),
  };
  try {
    const response = await fetch(LATEST_RELEASE_URL, options);
    const release = response.ok ? getInstallers(await response.json()) : null;
    if (release) return release;

    console.error({
      event: 'downloads.release-fallback',
      reason: response.ok ? 'invalid-release' : 'http-error',
      fallbackVersion: FALLBACK_RELEASE.version,
      status: response.status,
      githubRequestId:
        response.headers.get('x-github-request-id')?.slice(0, 128) ?? null,
      rateLimitRemaining:
        response.headers.get('x-ratelimit-remaining')?.slice(0, 32) ?? null,
      rateLimitReset:
        response.headers.get('x-ratelimit-reset')?.slice(0, 32) ?? null,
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
