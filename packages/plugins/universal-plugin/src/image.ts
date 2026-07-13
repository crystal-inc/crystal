/**
 * Neutral image-fill vocabulary: how an image paint fits its box, an optional
 * crop sub-region, and per-image TONE adjustments. Kept host-agnostic (no
 * `@repo/*`) like the rest of the SDK core; the per-host converters map these to
 * each tool's image model and REPORT anything a host can't represent.
 */

/** How an image texture fills the node's box. */
export type ImageScaleMode = 'fill' | 'contain' | 'cover' | 'crop' | 'tile';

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

/** `true` when every adjustment is (near) zero — a no-op tone that need not cross. */
export function adjustmentsAreNeutral(a: ImageAdjustments | undefined): boolean {
  if (a === undefined) return true;
  return IMAGE_ADJUSTMENT_KEYS.every((k) => Math.abs(a[k]) < 1e-6);
}

/**
 * A 2×3 affine crop transform, row-major `[a, b, tx, c, d, ty]`, selecting the
 * source sub-region under `crop` scale mode (identity = the whole image).
 */
export type ImageCropTransform = [number, number, number, number, number, number];

export const IDENTITY_CROP: ImageCropTransform = [1, 0, 0, 0, 1, 0];

export function cropIsIdentity(t: ImageCropTransform): boolean {
  return (
    t[0] === 1 && t[1] === 0 && t[2] === 0 && t[3] === 0 && t[4] === 1 && t[5] === 0
  );
}
