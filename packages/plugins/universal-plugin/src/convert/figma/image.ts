/// <reference types="@figma/plugin-typings" />
import {
  IMAGE_ADJUSTMENT_KEYS,
  type ImageAdjustments,
  type ImageCropTransform,
  type ImageScaleMode,
} from '../../image';

/**
 * Figma models image adjustments + crop + tile natively, so every neutral image
 * parameter maps 1:1:
 *   - tone → `ImagePaint.filters` (the SAME seven fields, `-1..1`);
 *   - scale mode → `ImagePaint.scaleMode` (`FILL`/`FIT`/`CROP`/`TILE`);
 *   - crop → `ImagePaint.imageTransform` (a 2×3, same box-space convention as
 *     the neutral crop — a pure reshape).
 */

/** Neutral 7-field tone → Figma `ImageFilters` (identical field set). */
export function neutralAdjustmentsToFigma(a: ImageAdjustments): ImageFilters {
  return {
    exposure: a.exposure,
    contrast: a.contrast,
    saturation: a.saturation,
    temperature: a.temperature,
    tint: a.tint,
    highlights: a.highlights,
    shadows: a.shadows,
  };
}

/** Inverse: Figma `ImageFilters` → neutral 7-field tone (absent field = 0). */
export function figmaFiltersToNeutral(f: ImageFilters | undefined): ImageAdjustments {
  const read = (k: (typeof IMAGE_ADJUSTMENT_KEYS)[number]): number => f?.[k] ?? 0;
  return {
    exposure: read('exposure'),
    contrast: read('contrast'),
    saturation: read('saturation'),
    temperature: read('temperature'),
    tint: read('tint'),
    highlights: read('highlights'),
    shadows: read('shadows'),
  };
}

/** Neutral scale mode → Figma `ImagePaint['scaleMode']` (1:1; `contain` = Figma FIT). */
export function neutralScaleModeToFigma(mode: ImageScaleMode): ImagePaint['scaleMode'] {
  switch (mode) {
    case 'fill':
      return 'FILL';
    case 'contain':
      return 'FIT';
    case 'cover':
      return 'CROP'; // Figma "cover"/fill-crop is expressed as CROP with a full transform
    case 'crop':
      return 'CROP';
    case 'tile':
      return 'TILE';
  }
}

/** A neutral crop 2×3 IS a Figma `imageTransform` with the rows unflattened. */
export function cropToFigmaTransform(t: ImageCropTransform): Transform {
  return [
    [t[0], t[1], t[2]],
    [t[3], t[4], t[5]],
  ];
}
