import { z } from 'zod';

const REPOSITORY = 'crystal-inc/crystal-releases';
const ARCHITECTURES = ['aarch64', 'x86_64'] as const;

// Every deployment offers the production release, so the origin is fixed. The
// channel file is what the API reads, and stays reachable when the API is not.
const SOURCES = {
  api: 'https://api.crystal.design/app-updates/manifest',
  channel: `https://raw.githubusercontent.com/${REPOSITORY}/main/channels/stable.json`,
} as const;

const updaterSchema = z.object({ url: z.string() });
const manifestSchema = z.object({
  channel: z.literal('stable'),
  releaseTag: z.string().regex(/^stable-\d+$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  platforms: z.object({
    'darwin-aarch64': updaterSchema,
    'darwin-x86_64': updaterSchema,
  }),
});

type StableRelease = {
  readonly version: string;
  readonly appleSilicon: string;
  readonly intel: string;
};

// Pin both chips to one published release, for when no source can be read.
export const FALLBACK_RELEASE: StableRelease = {
  version: '1.0.13',
  appleSilicon: `https://github.com/${REPOSITORY}/releases/download/stable-52083696265/Crystal_1.0.13_darwin-aarch64.dmg`,
  intel: `https://github.com/${REPOSITORY}/releases/download/stable-52083696265/Crystal_1.0.13_darwin-x86_64.dmg`,
};

/** The installers a release publishes beside the updater files its manifest lists. */
function getInstallers(value: unknown): StableRelease | null {
  const manifest = manifestSchema.safeParse(value);
  if (!manifest.success) return null;

  const { platforms, releaseTag, version } = manifest.data;
  const build = (arch: (typeof ARCHITECTURES)[number]) =>
    `https://github.com/${REPOSITORY}/releases/download/${releaseTag}/Crystal_${version}_darwin-${arch}`;
  if (
    ARCHITECTURES.some(
      (arch) => platforms[`darwin-${arch}`].url !== `${build(arch)}.app.tar.gz`,
    )
  )
    return null;

  return {
    version,
    appleSilicon: `${build('aarch64')}.dmg`,
    intel: `${build('x86_64')}.dmg`,
  };
}

async function readRelease(
  source: keyof typeof SOURCES,
): Promise<StableRelease | null> {
  const options = {
    headers: { accept: 'application/json', 'user-agent': 'crystal-landing' },
    cf: {
      cacheEverything: true,
      cacheTtlByStatus: { '200': 120, '201-599': -1 },
    },
    signal: AbortSignal.timeout(2500),
  };
  try {
    const response = await fetch(SOURCES[source], options);
    const release =
      response.status === 200 ? getInstallers(await response.json()) : null;
    if (release) return release;

    console.error({
      event: 'downloads.release-source-failed',
      source,
      reason: response.status === 200 ? 'invalid-release' : 'http-error',
      status: response.status,
    });
  } catch (error) {
    console.error({
      event: 'downloads.release-source-failed',
      source,
      reason: 'request-failed',
      errorName:
        error instanceof Error || error instanceof DOMException
          ? error.name.slice(0, 80)
          : 'UnknownError',
    });
  }
  return null;
}

export async function currentStableRelease(): Promise<StableRelease> {
  const release = (await readRelease('api')) ?? (await readRelease('channel'));
  if (release) return release;

  console.error({
    event: 'downloads.release-fallback',
    fallbackVersion: FALLBACK_RELEASE.version,
  });
  return FALLBACK_RELEASE;
}
