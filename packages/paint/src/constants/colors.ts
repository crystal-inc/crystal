import type { RGBA } from '../types/rgba';

export const BLACK: Readonly<RGBA> = Object.freeze({ r: 0, g: 0, b: 0, a: 1 });
export const WHITE: Readonly<RGBA> = Object.freeze({ r: 1, g: 1, b: 1, a: 1 });

/**
 * TODO: just replace it with some other colour for example shape placeholder colour
 *
 * The canonical flat colour an `ImagePaint` resolves to when image-fill
 * rendering is unavailable — at LOD, while the asset is unresolved, or on a
 * backend that doesn't paint image fills yet. The single source of truth for
 * this placeholder so every renderer (the PixiJS shell's `representativeSolidColor`
 * and the render-core wire encoder) flattens an image fill to the identical grey.
 */
export const IMAGE_PAINT_PLACEHOLDER: Readonly<RGBA> = Object.freeze({
  r: 0.91,
  g: 0.91,
  b: 0.91,
  a: 1,
});
