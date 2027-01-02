import { z } from 'zod';

const LATEST_RELEASES_URL =
  'https://api.github.com/repos/crystal-inc/crystal/releases?per_page=3';

const releasesSchema = z.array(
  z
    .object({
      name: z.string().nullable(),
      tag_name: z.string(),
      html_url: z.url(),
      published_at: z.string(),
    })
    .transform((release) => ({
      name: release.name || release.tag_name,
      url: release.html_url,
      publishedAt: release.published_at,
    })),
);

export type Release = z.output<typeof releasesSchema>[number];

/** The last three releases, newest first, as GitHub publishes them to anyone. */
export async function fetchLatestReleases(
  signal: AbortSignal,
): Promise<readonly Release[]> {
  const response = await fetch(LATEST_RELEASES_URL, { signal });
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status} for the releases`);
  }
  return releasesSchema.parse(await response.json());
}
