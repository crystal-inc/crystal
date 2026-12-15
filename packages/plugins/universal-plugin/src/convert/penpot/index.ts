import type { Fill } from '@penpot/plugin-types';
import type { HostConverter } from '../HostConverter';
import { linearGradient, radialGradient, solid, type Stop } from '../../paint';
import { Unavailable } from '../../errors';
import { convertPaintToPenpot, type PenpotStop } from './paint';
import {
  convertStrokeToPenpot,
  convertStrokeToNeutral,
  type PenpotHostStroke,
} from './stroke';
import {
  convertEffectToPenpot,
  convertEffectToNeutral,
  type PenpotEffect,
} from './effect';
import { penpotColorToNeutralHex } from './color';
import {
  penpotPointsToAngle,
  penpotPointsToGradientTransform,
} from './gradient';

export {
  penpotHorizontalToNeutral,
  penpotVerticalToNeutral,
  neutralConstraintToPenpotHorizontal,
  neutralConstraintToPenpotVertical,
  type PenpotConstraintHorizontal,
  type PenpotConstraintVertical,
} from './constraints';
export {
  neutralLayoutGridsToPenpotGuides,
  penpotGuidesToNeutralLayoutGrids,
} from './layoutGrid';
export {
  convertStrokeToPenpot,
  convertStrokeToNeutral,
  type PenpotHostStroke,
} from './stroke';
export {
  convertEffectToPenpot,
  convertEffectToNeutral,
  type PenpotEffect,
} from './effect';

/** The host's own fill representation. */
export type PenpotFill = Fill;

/** A Penpot gradient stop → neutral: `offset` renames to `position`, `opacity` folds back into the hex. */
function penpotStopToNeutral(s: PenpotStop): Stop {
  return {
    color: penpotColorToNeutralHex(s.color, s.opacity),
    position: s.offset,
  };
}

/**
 * The Penpot {@link HostConverter}: TOTAL + BIDIRECTIONAL.
 *
 * - `HPaint` = the Penpot {@link Fill}; `HStroke` = the native penpot {@link PenpotHostStroke};
 *   `HEffect` = {@link PenpotEffect} (a `shadow` | `blur` union: penpot has no single
 *   effect type). The NEUTRAL → HOST members return the {@link ConversionResult} envelope
 *   ({@link convertPaintToPenpot} reports gradient-shear, {@link convertStrokeToPenpot}
 *   reports dash-preset collapse; effect is lossless → `degrades: []`).
 * - `paintToNeutral` is the inbound inverse of {@link convertPaintToPenpot}. It reads
 *   solid fills AND both gradient types (`linear` + `radial`). Unlike Figma, RADIAL
 *   survives the round-trip in BOTH directions (Penpot supports it natively), so
 *   there is no outbound-only asymmetry here.
 * - `strokeToHost` / `strokeToNeutral` map a neutral SOLID-color stroke ↔ a native penpot
 *   `Stroke` (loud read degrade: gradient stroke paint, `strokeStyle` mixed/none/svg,
 *   arrow/marker or asymmetric caps; the write-side dash interval → strokeStyle preset
 *   reports its loss in `degrades`). `effectToHost` / `effectToNeutral` map the neutral
 *   effect kinds ↔ penpot shadows + layer blur (loud degrade: neutral `backgroundBlur`;
 *   penpot has no background blur).
 */
export const penpotConverter: HostConverter<
  PenpotFill,
  PenpotHostStroke,
  PenpotEffect
> = {
  host: 'penpot',
  paintToHost: convertPaintToPenpot,
  paintToNeutral(fill) {
    const g = fill.fillColorGradient;
    if (g) {
      switch (g.type) {
        case 'linear':
          return linearGradient({
            angle: penpotPointsToAngle(g),
            transform: penpotPointsToGradientTransform(g),
            stops: g.stops.map(penpotStopToNeutral),
            opacity: fill.fillOpacity,
          });
        case 'radial':
          return radialGradient({
            stops: g.stops.map(penpotStopToNeutral),
            opacity: fill.fillOpacity,
          });
        default: {
          const _never: never = g.type;
          throw new Unavailable(
            'paint.toNeutral',
            'penpot',
            `unknown gradient type: ${String(_never)}`,
          );
        }
      }
    }
    if (fill.fillColor !== undefined) {
      return solid(penpotColorToNeutralHex(fill.fillColor, fill.fillOpacity));
    }
    throw new Unavailable(
      'paint.toNeutral',
      'penpot',
      'penpot fill has neither a solid color nor a gradient',
    );
  },
  strokeToHost: convertStrokeToPenpot,
  strokeToNeutral: convertStrokeToNeutral,
  effectToHost: (effect) => ({
    value: convertEffectToPenpot(effect),
    degrades: [],
  }),
  effectToNeutral: convertEffectToNeutral,
};
