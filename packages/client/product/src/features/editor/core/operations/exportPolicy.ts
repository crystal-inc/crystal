import type { ExportResourceLimits } from '@repo/engine/export';

/**
 * Default resource ceilings applied by every editor-backed export path.
 *
 * `maxPixels` mirrors the largest picture render-core makes a file of
 * (`MAX_EXPORT_PIXELS`) and blocks a larger one before any work. `maxBytes` bounds
 * every encoded output; `maxMs` bounds resumable PNG/JPG work. PDF is
 * resolution-independent and the channel intentionally applies only its
 * encoded-byte ceiling.
 */
export const DEFAULT_EXPORT_LIMITS = {
  maxPixels: 2 ** 30 - 1,
  maxBytes: 256 * 1024 * 1024,
  maxMs: 30_000,
} satisfies ExportResourceLimits;

/** What render-core paints in one piece; `maxMs` is for a picture up to this size. */
const ONE_PIECE_PIXELS = 4096 * 4096;

/** The ceilings of one PNG or JPG: a larger picture may take longer in proportion. */
export function rasterExportLimits(
  bounds: { readonly width: number; readonly height: number } | undefined,
  scale: number,
): ExportResourceLimits {
  const pixels = bounds ? bounds.width * scale * bounds.height * scale : 0;
  return {
    ...DEFAULT_EXPORT_LIMITS,
    maxMs:
      DEFAULT_EXPORT_LIMITS.maxMs *
      Math.max(1, Math.ceil(pixels / ONE_PIECE_PIXELS)),
  };
}
