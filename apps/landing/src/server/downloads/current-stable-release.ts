import { z } from 'zod';

const REPOSITORY = 'crystal-inc/crystal-releases';
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download`;
const STABLE_MANIFEST_URL = 'https://api.crystal.design/app-updates/manifest';

const updateSchema = z.object({ url: z.string() });
const manifestSchema = z.object({
  version: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/),
  channel: z.literal('stable').optional(),
  releaseTag: z.string().optional(),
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

/**
 * The installers beside the updates a manifest names. Every release publishes
 * both under one tag, `Crystal_<version>_darwin-<arch>` with either ending.
 */
function getInstallers(value: unknown): StableRelease | null {
  const manifest = manifestSchema.safeParse(value);
  if (!manifest.success) return null;

  const { version, platforms, releaseTag } = manifest.data;
  const tag = /\/(stable-\d+)\/[^/]+$/.exec(
    platforms['darwin-aarch64'].url,
  )?.[1];
  if (!tag || (releaseTag !== undefined && tag !== releaseTag)) return null;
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

// A withdrawn release may still be GitHub Latest. Only the API can offer it again.
export async function currentStableRelease(): Promise<StableRelease | null> {
  try {
    const response = await fetch(STABLE_MANIFEST_URL, {
      headers: { 'user-agent': 'crystal-landing' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 204) return null;
    const release =
      response.status === 200 ? getInstallers(await response.json()) : null;
    if (release) return release;

    console.error({
      event: 'downloads.release-unavailable',
      reason: response.status === 200 ? 'invalid-release' : 'http-error',
      status: response.status,
      retryAfter: response.headers.get('retry-after')?.slice(0, 32) ?? null,
    });
  } catch (error) {
    console.error({
      event: 'downloads.release-unavailable',
      reason: 'request-failed',
      errorName:
        error instanceof Error || error instanceof DOMException
          ? error.name.slice(0, 80)
          : 'UnknownError',
    });
  }
  return null;
}
