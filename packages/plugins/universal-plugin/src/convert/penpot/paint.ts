import type { Fill, Gradient } from '@penpot/plugin-types';
import type { Paint as NeutralPaint, Stop as NeutralStop } from '../../paint';
import { Unavailable } from '../../errors';
import { neutralHexToPenpot } from './color';
import { angleToPenpotPoints, gradientTransformToPenpotPoints } from './gradient';

/** One Penpot gradient stop — the element type of {@link Gradient.stops}. */
export type PenpotStop = Gradient['stops'][number];

/**
 * A neutral gradient stop → a Penpot stop: the hex's alpha splits out onto the
 * stop's separate `opacity`, `position` renames to `offset`.
 */
function neutralStopToPenpot(s: NeutralStop): PenpotStop {
  const { fillColor, fillOpacity } = neutralHexToPenpot(s.color);
  return { color: fillColor, opacity: fillOpacity, offset: s.position };
}

/**
 * Convert a neutral {@link NeutralPaint} into a Penpot {@link Fill}.
 *
 * - `solid` → `{ fillColor, fillOpacity }`, folding the paint-level opacity into
 *   the hex's own alpha.
 * - `linear-gradient` → `fillColorGradient` with `type: 'linear'`, box-normalized
 *   [0,1] endpoints from the CSS angle, and per-stop color+opacity+offset.
 * - `radial-gradient` → the SAME shape with `type: 'radial'` — Penpot supports
 *   radial gradients NATIVELY, so this is a real conversion (unlike Figma, which
 *   throws here). Endpoints default to a box-centered radial; only the stops are
 *   carried (center/radius geometry is not round-tripped in v1, matching the
 *   inbound reader).
 */
export function convertPaintToPenpot(paint: NeutralPaint): Fill {
  switch (paint.type) {
    case 'solid': {
      const { fillColor, fillOpacity } = neutralHexToPenpot(paint.color);
      return { fillColor, fillOpacity: fillOpacity * (paint.opacity ?? 1) };
    }
    case 'linear-gradient': {
      // A bearing transform maps to Penpot handles via the matrix axis (shear is
      // dropped — see gradientTransformToPenpotPoints); axis-aligned uses the angle.
      // The shear loss is REPORTED on `.exact` (never silent); this Fill-returning
      // path has no report channel, so the flag is discarded here — surfacing it
      // through the apply path is the same cross-cutting work the strokeDash/image
      // `exact:false` degrades await (see the descriptor-honesty test note).
      const points = paint.transform
        ? gradientTransformToPenpotPoints(paint.transform).points
        : angleToPenpotPoints(paint.angle);
      return {
        fillColorGradient: {
          type: 'linear',
          ...points,
          width: 1,
          stops: paint.stops.map(neutralStopToPenpot),
        },
      };
    }
    case 'radial-gradient': {
      return {
        fillColorGradient: {
          type: 'radial',
          startX: 0.5,
          startY: 0.5,
          endX: 0.5,
          endY: 1,
          width: 1,
          stops: paint.stops.map(neutralStopToPenpot),
        },
      };
    }
    default: {
      const _never: never = paint;
      throw new Unavailable('node.fill', 'penpot', `unsupported paint type: ${JSON.stringify(_never)}`);
    }
  }
}
