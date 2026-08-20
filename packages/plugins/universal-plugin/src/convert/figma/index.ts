/// <reference types="@figma/plugin-typings" />
import type { HostConverter } from '../HostConverter';
import { imageFill, linearGradient, solid } from '../../paint';
import { Unavailable } from '../../errors';
import { convertPaintToFigma } from './paint';
import { convertStrokeToFigma, convertStrokeToNeutral, type FigmaStroke } from './stroke';
import { convertEffectToFigma, convertEffectToNeutral } from './effect';
import { figmaRGBToHex } from './color';
import { gradientTransformToAngle, figmaTransformToFlat } from './gradientTransform';
import {
  figmaFiltersToNeutral,
  figmaScaleModeToNeutral,
  figmaTransformToCrop,
} from './image';
import { adjustmentsAreNeutral } from '../../image';
import { FIGMA_PAINT_KINDS, readFigmaPaintKind } from '../../vocabulary/figma';

export { figmaConstraintToNeutral, neutralConstraintToFigma } from './constraints';
export { neutralLayoutGridsToFigma, figmaLayoutGridsToNeutral } from './layoutGrid';
export { figmaBlendModeToNeutral, neutralBlendModeToFigma } from './blendMode';
export { convertStrokeToFigma, convertStrokeToNeutral, type FigmaStroke, type FigmaStrokeAlign } from './stroke';
export { convertEffectToFigma, convertEffectToNeutral } from './effect';
export { figmaCapToNeutral, neutralCapToFigma } from './strokeDash';
export { figmaScaleModeToNeutral, neutralScaleModeToFigma } from './image';

/**
 * The Figma {@link HostConverter} — TOTAL + BIDIRECTIONAL.
 *
 * - `HPaint` = the ambient figma `Paint`; `HStroke` = {@link FigmaStroke} (figma has
 *   no single stroke object — a node carries `strokes: Paint[]` + `strokeWeight` +
 *   `strokeAlign` + `dashPattern` + `strokeCap`, so `FigmaStroke` reifies ONE of them);
 *   `HEffect` = the ambient figma `Effect`.
 * - `paintToNeutral` is the inbound inverse of {@link convertPaintToFigma}. It
 *   reads `SOLID`, `GRADIENT_LINEAR`, and `IMAGE` back; every other figma paint
 *   type throws, under the capability the shared figma vocabulary names for it.
 *   Radial is symmetrically absent — `paintToHost` cannot emit one and this cannot
 *   read one — even though the NEUTRAL model has a radial gradient. Both refusals
 *   now name `node.radialGradientFill`, whose registry cell says `unavailable` on
 *   figma, so the boundary and the converter agree instead of contradicting.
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
      case FIGMA_PAINT_KINDS.solid.figma:
        return solid(figmaRGBToHex(hostPaint.color, hostPaint.opacity ?? 1));
      case FIGMA_PAINT_KINDS['linear-gradient'].figma:
        return linearGradient({
          // Preserve the full matrix (rotation/shear) on the neutral paint; `angle`
          // stays a derived fallback so axis-only consumers still work.
          angle: gradientTransformToAngle(hostPaint.gradientTransform),
          transform: figmaTransformToFlat(hostPaint.gradientTransform),
          stops: hostPaint.gradientStops.map((s) => ({
            color: figmaRGBToHex({ r: s.color.r, g: s.color.g, b: s.color.b }, s.color.a),
            position: s.position,
          })),
        });
      case FIGMA_PAINT_KINDS.image.figma: {
        if (hostPaint.imageHash === null) {
          throw new Unavailable('paint.toNeutral', 'figma', 'image paint has no image hash');
        }
        const adjustments = figmaFiltersToNeutral(hostPaint.filters);
        return imageFill({
          imageHash: hostPaint.imageHash,
          scaleMode: figmaScaleModeToNeutral(hostPaint.scaleMode),
          ...(hostPaint.opacity === undefined || hostPaint.opacity === 1 ? {} : { opacity: hostPaint.opacity }),
          ...(adjustmentsAreNeutral(adjustments) ? {} : { adjustments }),
          ...(hostPaint.imageTransform ? { cropTransform: figmaTransformToCrop(hostPaint.imageTransform) } : {}),
          ...(hostPaint.scalingFactor === undefined ? {} : { tileScale: hostPaint.scalingFactor }),
        });
      }
      default: {
        // Named through the shared table wherever the table HAS a name for it, so
        // a refusal a reader is shown can be looked up in the registry instead of
        // being a string only this line knows — the CRY-171 defect, one direction
        // over. A figma paint kind the table does not account for at all, or one
        // the neutral model has no member for, keeps the generic name because
        // there is genuinely no capability to point at.
        const kind = readFigmaPaintKind(hostPaint.type);
        const capability = kind === undefined ? null : FIGMA_PAINT_KINDS[kind].capability;
        throw new Unavailable(
          capability ?? 'paint.toNeutral',
          'figma',
          `cannot read figma paint type: ${hostPaint.type}`,
        );
      }
    }
  },
  strokeToHost: (s) => ({ value: convertStrokeToFigma(s), degrades: [] }),
  strokeToNeutral: convertStrokeToNeutral,
  effectToHost: (effect) => ({ value: convertEffectToFigma(effect), degrades: [] }),
  effectToNeutral: convertEffectToNeutral,
};
