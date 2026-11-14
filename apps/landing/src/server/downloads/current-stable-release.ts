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
  version: string;
  appleSilicon: string;
  intel: string;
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

export async function currentStableRelease(): Promise<StableRelease | null> {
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
    return response.ok ? getInstallers(await response.json()) : null;
  } catch {
    return null;
  }
}
