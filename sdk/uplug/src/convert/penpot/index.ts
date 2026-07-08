import type { Fill } from '@penpot/plugin-types';
import type { HostConverter } from '../HostConverter';
import { linearGradient, radialGradient, solid, type Stop } from '../../paint';
import { Unavailable } from '../../errors';
import { convertPaintToPenpot, type PenpotStop } from './paint';
import { penpotColorToNeutralHex } from './color';
import { penpotPointsToAngle, penpotPointsToGradientTransform } from './gradient';

export {
  penpotHorizontalToNeutral,
  penpotVerticalToNeutral,
  neutralConstraintToPenpotHorizontal,
  neutralConstraintToPenpotVertical,
  type PenpotConstraintHorizontal,
  type PenpotConstraintVertical,
} from './constraints';
export { neutralLayoutGridsToPenpotGuides, penpotGuidesToNeutralLayoutGrids } from './layoutGrid';

/** The host's own fill representation. */
export type PenpotFill = Fill;
/**
 * No penpot stroke shape is modelled yet (a stroke is `strokeColor` + width +
 * alignment + style, not one paint object), so `unknown` is the honest
 * placeholder — mirrors the figma converter's `HStroke`.
 */
export type PenpotStroke = unknown;

/** A Penpot gradient stop → neutral: `offset` renames to `position`, `opacity` folds back into the hex. */
function penpotStopToNeutral(s: PenpotStop): Stop {
  return { color: penpotColorToNeutralHex(s.color, s.opacity), position: s.offset };
}

/**
 * The Penpot {@link HostConverter} — TOTAL + BIDIRECTIONAL.
 *
 * - `HPaint` = the Penpot {@link Fill}; `HStroke` = `unknown` (see {@link PenpotStroke}).
 * - `paintToNeutral` is the inbound inverse of {@link convertPaintToPenpot}. It reads
 *   solid fills AND both gradient types (`linear` + `radial`). Unlike Figma, RADIAL
 *   survives the round-trip in BOTH directions — Penpot supports it natively — so
 *   there is no outbound-only asymmetry here.
 * - `strokeToHost` / `strokeToNeutral` throw the same typed `Unavailable` the apply
 *   path throws today; wiring strokes later fills the bodies, it doesn't add a method.
 */
export const penpotConverter: HostConverter<PenpotFill, PenpotStroke> = {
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
          });
        case 'radial':
          return radialGradient({ stops: g.stops.map(penpotStopToNeutral) });
        default: {
          const _never: never = g.type;
          throw new Unavailable('paint.toNeutral', 'penpot', `unknown gradient type: ${String(_never)}`);
        }
      }
    }
    if (fill.fillColor !== undefined) {
      return solid(penpotColorToNeutralHex(fill.fillColor, fill.fillOpacity));
    }
    throw new Unavailable('paint.toNeutral', 'penpot', 'penpot fill has neither a solid color nor a gradient');
  },
  strokeToHost() {
    throw new Unavailable('stroke', 'penpot', 'stroke ↔ penpot conversion not yet mapped');
  },
  strokeToNeutral() {
    throw new Unavailable('stroke', 'penpot', 'stroke ↔ penpot conversion not yet mapped');
  },
  effectToHost() {
    throw new Unavailable('effect', 'penpot', 'effect ↔ penpot conversion not yet mapped');
  },
  effectToNeutral() {
    throw new Unavailable('effect', 'penpot', 'effect ↔ penpot conversion not yet mapped');
  },
};
