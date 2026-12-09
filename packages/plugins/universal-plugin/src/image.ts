/**
 * Neutral image-fill vocabulary: how an image paint fits its box, an optional
 * crop sub-region, and per-image TONE adjustments. Kept host-agnostic (no
 * `@repo/*`) like the rest of the SDK core; the per-host converters map these to
 * each tool's image model and REPORT anything a host can't represent.
 */

/** How an image paint maps to the four native Figma/Crystal paint modes. */
export type ImageScaleMode = 'fill' | 'fit' | 'crop' | 'tile';

/** How a dedicated image node fits its raster into its box. */
export type ImageFit = 'fill' | 'contain' | 'cover' | 'crop' | 'tile';

export const IMAGE_SCALE_MODES = [
  'fill',
  'fit',
  'crop',
  'tile',
] as const satisfies readonly ImageScaleMode[];
export const IMAGE_FITS = [
  'fill',
  'contain',
  'cover',
  'crop',
  'tile',
] as const satisfies readonly ImageFit[];

export function isImageScaleMode(value: unknown): value is ImageScaleMode {
  return (
    typeof value === 'string' &&
    IMAGE_SCALE_MODES.includes(value as ImageScaleMode)
  );
}

export function isImageFit(value: unknown): value is ImageFit {
  return typeof value === 'string' && IMAGE_FITS.includes(value as ImageFit);
}

/** Atomic patch for a dedicated image node; `null` explicitly clears an optional field. */
export interface ImageNodePropertiesPatch {
  fit?: ImageFit;
  adjustments?: ImageAdjustments | null;
  cropTransform?: ImageCropTransform | null;
  tileScale?: number | null;
}

/**
 * Seven tone adjustments, each normalized to `-1..1` (0 = neutral). The set and
 * order mirror the design tools that expose an identical control cluster, so a
 * host with the same cluster round-trips losslessly.
 */
export interface ImageAdjustments {
  exposure: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  highlights: number;
  shadows: number;
}

/** The seven tone keys in canonical order — the single source for iteration. */
export const IMAGE_ADJUSTMENT_KEYS = [
  'exposure',
  'contrast',
  'saturation',
  'temperature',
  'tint',
  'highlights',
  'shadows',
] as const satisfies readonly (keyof ImageAdjustments)[];

/** Closed runtime guard for the exact seven-field, normalized adjustment value. */
export function isCanonicalImageAdjustments(
  value: unknown,
): value is ImageAdjustments {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  return (
    keys.length === IMAGE_ADJUSTMENT_KEYS.length &&
    keys.every((key) =>
      IMAGE_ADJUSTMENT_KEYS.includes(key as keyof ImageAdjustments),
    ) &&
    IMAGE_ADJUSTMENT_KEYS.every((key) => {
      const field = record[key];
      return (
        typeof field === 'number' &&
        Number.isFinite(field) &&
        field >= -1 &&
        field <= 1
      );
    })
  );
}

/** `true` when every adjustment is (near) zero — a no-op tone that need not cross. */
export function adjustmentsAreNeutral(
  a: ImageAdjustments | undefined,
): boolean {
  if (a === undefined) return true;
  return IMAGE_ADJUSTMENT_KEYS.every((k) => Math.abs(a[k]) < 1e-6);
}

/**
 * A 2×3 affine crop transform, row-major `[a, b, tx, c, d, ty]`, selecting the
 * source sub-region under `crop` scale mode (identity = the whole image).
 */
export type ImageCropTransform = [
  number,
  number,
  number,
  number,
  number,
  number,
];

export function isImageCropTransform(
  value: unknown,
): value is ImageCropTransform {
  return (
    Array.isArray(value) &&
    value.length === 6 &&
    value.every((field) => typeof field === 'number' && Number.isFinite(field))
  );
}

export const IDENTITY_CROP: ImageCropTransform = [1, 0, 0, 0, 1, 0];

export function cropIsIdentity(t: ImageCropTransform): boolean {
  return (
    t[0] === 1 &&
    t[1] === 0 &&
    t[2] === 0 &&
    t[3] === 0 &&
    t[4] === 1 &&
    t[5] === 0
  );
}
