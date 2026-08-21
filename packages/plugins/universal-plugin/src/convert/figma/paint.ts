/// <reference types="@figma/plugin-typings" />
import type { Paint as NeutralPaint } from '../../paint';
import { Unavailable } from '../../errors';
import { hexToFigmaRGB } from './color';
import { FIGMA_PAINT_KINDS } from '../../vocabulary/figma';
import { angleToGradientTransform, flatToFigmaTransform } from './gradientTransform';
import {
  cropToFigmaTransform,
  neutralAdjustmentsToFigma,
  neutralScaleModeToFigma,
} from './image';

/**
 * Convert a neutral {@link NeutralPaint} into a Figma `Paint` (the ambient global
 * from `@figma/plugin-typings`).
 *
 * - `solid` → `SOLID`, combining the hex's own alpha with the paint-level opacity.
 * - `linear-gradient` → `GRADIENT_LINEAR` with RGBA color-stops + a
 *   {@link angleToGradientTransform} transform.
 * - `radial-gradient` → throws a typed {@link Unavailable}: a guessed radial
 *   transform renders silently broken, so this is the honest "not yet" that
 *   flips to a real conversion in one place.
 */
export function convertPaintToFigma(paint: NeutralPaint): Paint {
  switch (paint.type) {
    case 'solid': {
      const { color, opacity } = hexToFigmaRGB(paint.color);
      return { type: FIGMA_PAINT_KINDS.solid.figma, color, opacity: opacity * (paint.opacity ?? 1) };
    }
    case 'linear-gradient': {
      return {
        type: FIGMA_PAINT_KINDS['linear-gradient'].figma,
        gradientStops: paint.stops.map((s) => {
          const c = hexToFigmaRGB(s.color);
          return { position: s.position, color: { r: c.color.r, g: c.color.g, b: c.color.b, a: c.opacity } };
        }),
        // A bearing transform (rotation/shear) maps 1:1 to Figma's gradientTransform
        // (same box→unit convention); axis-aligned gradients fall back to the angle.
        gradientTransform: paint.transform
          ? flatToFigmaTransform(paint.transform)
          : angleToGradientTransform(paint.angle),
        opacity: paint.opacity ?? 1,
      };
    }
    case 'radial-gradient': {
      // The refusal names the capability the SHARED TABLE gives for this paint
      // kind, not a name invented here. That is the whole point of the column:
      // until CRY-168 this threw under `node.radialGradientFill`, a method the
      // registry had never heard of, while the registry called `node.gradientFill`
      // `degrade` on figma — so a value the registry believed was degradable was
      // in practice a hard refusal under a name nothing could look up, and that
      // refusal poisoned a whole write frame (CRY-171). A test now asserts every
      // capability this table names is a row the registry actually carries.
      throw new Unavailable(
        FIGMA_PAINT_KINDS['radial-gradient'].capability,
        'figma',
        'radial gradient → Figma gradientTransform not yet mapped',
      );
    }
    case 'image':
      return {
        type: FIGMA_PAINT_KINDS.image.figma,
        imageHash: paint.imageHash,
        scaleMode: neutralScaleModeToFigma(paint.scaleMode),
        opacity: paint.opacity ?? 1,
        ...(paint.adjustments ? { filters: neutralAdjustmentsToFigma(paint.adjustments) } : {}),
        ...(paint.cropTransform ? { imageTransform: cropToFigmaTransform(paint.cropTransform) } : {}),
        ...(paint.tileScale === undefined ? {} : { scalingFactor: paint.tileScale }),
      };
    default: {
      const _never: never = paint;
      throw new Unavailable('node.solidFill', 'figma', `unsupported paint type: ${JSON.stringify(_never)}`);
    }
  }
}
