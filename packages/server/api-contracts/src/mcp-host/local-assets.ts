import { z } from 'zod/v4';
import { MCP_HOST_MAX_BODY_BYTES } from './relay';

/** What the relay wraps around a call's arguments (JSON-RPC, ids, context). */
const ENVELOPE_BYTES = 64 * 1024;

/**
 * Files an agent brings into a design by naming them (an `edit` `asset` op's
 * `path` or `url`). The design tools may run where the user's disk is out of
 * reach (a hosted document's tools run on the server), so the file is read on
 * the user's machine, by the MCP connection the agent called through, and
 * travels inside the call as `files`. The tools never read a path themselves.
 */

/**
 * How much an agent may bring in. There is no limit on the number of files:
 * what bounds one edit is the request that carries it. The edit call, its
 * files inside it as base64, crosses the relay's host bridge whole
 * (`MCP_HOST_MAX_BODY_BYTES`, 16 MiB); every later hop (the editor's call to
 * the server, the Local AI helper's control pipe, the document write) takes at
 * least that.
 */
export const LOCAL_ASSET_LIMITS = {
  /** One file; the document keeps raster images up to this size. */
  maxFileBytes: 8 * 1024 * 1024,
  /** The whole edit call, JSON with every file's base64 in it. */
  maxCallBytes: MCP_HOST_MAX_BODY_BYTES - ENVELOPE_BYTES,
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

/** The files one asset op carries (one, or a folder's); the call's size bounds how many. */
export const LocalAssetFilesSchema = z.array(LocalAssetFileSchema).min(1);

/**
 * Why the connection could not bring an asset op's `path` or `url` in (no such
 * file, outside the folders the agent may read, not an image, a failed
 * download, …). The op then travels with this field instead of `files`, and
 * the design tools skip that op, with the ops that build on it, and report
 * the reason, while the rest of the edit lands. A connection sends it only to
 * tools whose `edit` schema declares it on the asset op; to tools before it,
 * the failure still refuses the whole call.
 */
export const LOCAL_ASSET_UNREAD_FIELD = 'unread';
export const LocalAssetUnreadSchema = z.string().min(1).max(2000);
