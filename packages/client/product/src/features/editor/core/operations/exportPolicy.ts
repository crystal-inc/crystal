import type { ExportResourceLimits } from '@repo/engine/export';

/**
 * Default resource ceilings applied by every editor-backed export path.
 *
 * `maxPixels` mirrors render-core's 4096² device-pixel ceiling and blocks an
 * oversized raster before allocation. `maxBytes` bounds every encoded output;
 * `maxMs` bounds resumable PNG/JPG work. PDF is resolution-independent and the
 * channel intentionally applies only its encoded-byte ceiling.
 */
export const DEFAULT_EXPORT_LIMITS: ExportResourceLimits = {
  maxPixels: 4096 * 4096,
  maxBytes: 256 * 1024 * 1024,
  maxMs: 30_000,
};
