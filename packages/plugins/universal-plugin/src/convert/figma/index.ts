/// <reference types="@figma/plugin-typings" />
import type { HostConverter } from '../HostConverter';
import { linearGradient, solid } from '../../paint';
import { Unavailable } from '../../errors';
import { convertPaintToFigma } from './paint';
import { figmaRGBToHex } from './color';
import { gradientTransformToAngle, figmaTransformToFlat } from './gradientTransform';

export { figmaConstraintToNeutral, neutralConstraintToFigma } from './constraints';
export { neutralLayoutGridsToFigma, figmaLayoutGridsToNeutral } from './layoutGrid';
export { neutralBlendModeToFigma } from './blendMode';

/**
 * The Figma {@link HostConverter} — TOTAL + BIDIRECTIONAL.
 *
 * - `HPaint` = the ambient figma `Paint`; `HStroke` = `unknown` (no host stroke
 *   shape is modelled yet — a figma stroke is `Paint[]` + weight + align, not one
 *   object, so `unknown` is the honest placeholder rather than pretending a stroke
 *   is a `Paint`). The stroke members exist for totality and throw the same
 *   `Unavailable` the apply path throws today; wiring strokes later fills the
 *   bodies, it doesn't add a method.
 * - `paintToNeutral` is the inbound inverse of {@link convertPaintToFigma}. It
 *   reads `SOLID` + `GRADIENT_LINEAR` back; every other figma paint type throws.
 *   Radial is a documented outbound-only asymmetry — `paintToHost` can't emit it,
 *   so there's nothing to read back.
 */
export const figmaConverter: HostConverter<Paint, unknown> = {
  host: 'figma',
  paintToHost: convertPaintToFigma,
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
            color: figmaRGBToHex({ r: s.color.r, g: s.color.g, b: s.color.b }, s.color.a),
            position: s.position,
          })),
        });
      default:
        throw new Unavailable('paint.toNeutral', 'figma', `cannot read figma paint type: ${hostPaint.type}`);
    }
  },
  strokeToHost() {
    throw new Unavailable('stroke', 'figma', 'stroke ↔ figma conversion not yet mapped');
  },
  strokeToNeutral() {
    throw new Unavailable('stroke', 'figma', 'stroke ↔ figma conversion not yet mapped');
  },
  effectToHost() {
    throw new Unavailable('effect', 'figma', 'effect ↔ figma conversion not yet mapped');
  },
  effectToNeutral() {
    throw new Unavailable('effect', 'figma', 'effect ↔ figma conversion not yet mapped');
  },
};
