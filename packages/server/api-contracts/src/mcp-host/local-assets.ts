import { z } from 'zod/v4';

/**
 * Files an agent brings into a design by naming them (an `edit` `asset` op's
 * `path` or `url`). The design tools may run where the user's disk is out of
 * reach (a hosted document's tools run on the server), so the file is read on
 * the user's machine, by the MCP connection the agent called through, and
 * travels inside the call as `files`. The tools never read a path themselves.
 */

/** What one asset op carries once it has been read. */
export const LOCAL_ASSET_LIMITS = {
  /** One file; the document keeps raster images up to this size. */
  maxFileBytes: 8 * 1024 * 1024,
  /** Files one `path` (a folder) or one call brings. */
  maxFiles: 16,
  /** All files of one call, before base64: what fits the relay's 16 MiB body. */
  maxTotalBytes: 11 * 1024 * 1024,
} as const;

/** The kinds of file an asset op places. */
export const LOCAL_ASSET_MEDIA_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'font/ttf',
  'font/otf',
  'font/woff',
  'font/woff2',
] as const;
export type LocalAssetMediaType = (typeof LOCAL_ASSET_MEDIA_TYPES)[number];

/** The file name extensions each kind is read under. */
export const LOCAL_ASSET_EXTENSIONS: Readonly<
  Record<string, LocalAssetMediaType>
> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const base64Limit = Math.ceil(LOCAL_ASSET_LIMITS.maxFileBytes / 3) * 4;

/** One file as read: a copy, never a link back to where it came from. */
export const LocalAssetFileSchema = z.strictObject({
  /** The file's own name, which names the layer it becomes. */
  name: z.string().min(1).max(255),
  /** What the bytes are (checked against them by the reader and again where they land). */
  mediaType: z.enum(LOCAL_ASSET_MEDIA_TYPES),
  /** The bytes, base64. */
  data: z.string().min(1).max(base64Limit),
  /** Where it was read from: kept with the design as provenance only. */
  source: z.strictObject({
    kind: z.enum(['path', 'url']),
    value: z.string().min(1).max(4096),
  }),
});
export type LocalAssetFile = z.infer<typeof LocalAssetFileSchema>;

/** The files one asset op carries (one, or a folder's). */
export const LocalAssetFilesSchema = z
  .array(LocalAssetFileSchema)
  .min(1)
  .max(LOCAL_ASSET_LIMITS.maxFiles);
