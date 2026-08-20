/// <reference types="@figma/plugin-typings" />
import {
  IMAGE_ADJUSTMENT_KEYS,
  type ImageAdjustments,
  type ImageCropTransform,
  type ImageScaleMode,
} from '../../image';
import { Unavailable } from '../../errors';
import {
  FIGMA_IMAGE_SCALE_MODES,
  figmaAffineToFlat6,
  flat6ToFigmaAffine,
  readFigmaScaleMode,
} from '../../vocabulary/figma';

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

/**
 * Neutral image-paint scale mode → Figma `ImagePaint['scaleMode']` (1:1). The
 * decision lives in `vocabulary/figma`, shared with Crystal's `.fig` importer —
 * which needs the SAME rows read into CSS `object-fit` words, and where the
 * terminology clash (figma `FILL` is CSS `cover`, not a stretch) is stated once.
 */
export function neutralScaleModeToFigma(mode: ImageScaleMode): ImagePaint['scaleMode'] {
  return FIGMA_IMAGE_SCALE_MODES[mode].figma;
}

export function figmaScaleModeToNeutral(mode: ImagePaint['scaleMode']): ImageScaleMode {
  const out = readFigmaScaleMode(mode);
  if (out === undefined) {
    throw new Unavailable('node.imageFill', 'figma', `unknown figma image scale mode: ${JSON.stringify(mode)}`);
  }
  return out;
}

/**
 * A neutral crop 2×3 IS a Figma `imageTransform` with the rows unflattened — the
 * same row-major reshape the gradient transform uses, so it goes through the one
 * shared flattening rather than a second copy of the field order.
 */
export function cropToFigmaTransform(t: ImageCropTransform): Transform {
  return flat6ToFigmaAffine(t) as Transform;
}

export function figmaTransformToCrop(t: Transform): ImageCropTransform {
  return figmaAffineToFlat6(t);
}
