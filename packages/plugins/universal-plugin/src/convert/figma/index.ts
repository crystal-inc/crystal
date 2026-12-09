/// <reference types="@figma/plugin-typings" />
import type { HostConverter } from '../HostConverter';
import { imageFill, linearGradient, solid } from '../../paint';
import { Unavailable } from '../../errors';
import { convertPaintToFigma } from './paint';
import {
  convertStrokeToFigma,
  convertStrokeToNeutral,
  type FigmaStroke,
} from './stroke';
import { convertEffectToFigma, convertEffectToNeutral } from './effect';
import { figmaRGBToHex } from './color';
import {
  gradientTransformToAngle,
  figmaTransformToFlat,
} from './gradientTransform';
import {
  figmaFiltersToNeutral,
  figmaScaleModeToNeutral,
  figmaTransformToCrop,
} from './image';
import { adjustmentsAreNeutral } from '../../image';

export {
  figmaConstraintToNeutral,
  neutralConstraintToFigma,
} from './constraints';
export {
  neutralLayoutGridsToFigma,
  figmaLayoutGridsToNeutral,
} from './layoutGrid';
export { neutralBlendModeToFigma } from './blendMode';
export {
  convertStrokeToFigma,
  convertStrokeToNeutral,
  type FigmaStroke,
  type FigmaStrokeAlign,
} from './stroke';
export { convertEffectToFigma, convertEffectToNeutral } from './effect';

/**
 * The Figma {@link HostConverter} — TOTAL + BIDIRECTIONAL.
 *
 * - `HPaint` = the ambient figma `Paint`; `HStroke` = {@link FigmaStroke} (figma has
 *   no single stroke object — a node carries `strokes: Paint[]` + `strokeWeight` +
 *   `strokeAlign` + `dashPattern` + `strokeCap`, so `FigmaStroke` reifies ONE of them);
 *   `HEffect` = the ambient figma `Effect`.
 * - `paintToNeutral` is the inbound inverse of {@link convertPaintToFigma}. It
 *   reads `SOLID`, `GRADIENT_LINEAR`, and `IMAGE` back; every other figma paint
 *   type throws.
 *   Radial is a documented outbound-only asymmetry — `paintToHost` can't emit it,
 *   so there's nothing to read back.
 * - `strokeToHost` / `strokeToNeutral` map a neutral SOLID-color stroke ↔ a `FigmaStroke`
 *   (loud degrade: a gradient-painted figma stroke has no neutral shape; a non-zero
 *   `dashPhase` has no figma representation). `effectToHost` / `effectToNeutral` map the
 *   four neutral effect kinds ↔ figma's four (loud degrade: a non-`NORMAL` shadow blend,
 *   a `PROGRESSIVE` blur, or a figma effect kind the neutral model lacks).
 */
export const figmaConverter: HostConverter<Paint, FigmaStroke, Effect> = {
  host: 'figma',
  // Figma's neutral → host conversions are lossless (a construct it can't emit —
  // radial gradient, gradient stroke paint, non-zero dashPhase — throws Unavailable),
  // so every envelope carries `degrades: []`.
  paintToHost: (paint) => ({ value: convertPaintToFigma(paint), degrades: [] }),
  paintToNeutral(hostPaint) {
    switch (hostPaint.type) {
      case 'SOLID':
        return solid(figmaRGBToHex(hostPaint.color, hostPaint.opacity ?? 1));
      case 'GRADIENT_LINEAR':
        return linearGradient({
          // Preserve the full matrix (rotation/shear) on the neutral paint; `angle`
          // stays a derived fallback so axis-only consumers still work.
          angle: gradientTransformToAngle(hostPaint.gradientTransform),
          transform: figmaTransformToFlat(hostPaint.gradientTransform),
          stops: hostPaint.gradientStops.map((s) => ({
            color: figmaRGBToHex(
              { r: s.color.r, g: s.color.g, b: s.color.b },
              s.color.a,
            ),
            position: s.position,
          })),
        });
      case 'IMAGE': {
        if (hostPaint.imageHash === null) {
          throw new Unavailable(
            'paint.toNeutral',
            'figma',
            'image paint has no image hash',
          );
        }
        const adjustments = figmaFiltersToNeutral(hostPaint.filters);
        return imageFill({
          imageHash: hostPaint.imageHash,
          scaleMode: figmaScaleModeToNeutral(hostPaint.scaleMode),
          ...(hostPaint.opacity === undefined || hostPaint.opacity === 1
            ? {}
            : { opacity: hostPaint.opacity }),
          ...(adjustmentsAreNeutral(adjustments) ? {} : { adjustments }),
          ...(hostPaint.imageTransform
            ? { cropTransform: figmaTransformToCrop(hostPaint.imageTransform) }
            : {}),
          ...(hostPaint.scalingFactor === undefined
            ? {}
            : { tileScale: hostPaint.scalingFactor }),
        });
      }
      default:
        throw new Unavailable(
          'paint.toNeutral',
          'figma',
          `cannot read figma paint type: ${hostPaint.type}`,
        );
    }
  },
  strokeToHost: (s) => ({ value: convertStrokeToFigma(s), degrades: [] }),
  strokeToNeutral: convertStrokeToNeutral,
  effectToHost: (effect) => ({
    value: convertEffectToFigma(effect),
    degrades: [],
  }),
  effectToNeutral: convertEffectToNeutral,
};
