import type { Fill, Gradient } from '@penpot/plugin-types';
import type { Paint as NeutralPaint, Stop as NeutralStop } from '../../paint';
import type { ConversionResult } from '../HostConverter';
import type { DegradeDetail } from '../../degrade';
import { Unavailable } from '../../errors';
import { neutralHexToPenpot } from './color';
import {
  angleToPenpotPoints,
  gradientTransformToPenpotPoints,
} from './gradient';

/** One Penpot gradient stop: the element type of {@link Gradient.stops}. */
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
 *   [0,1] endpoints from the CSS angle, per-stop color+opacity+offset, and
 *   separate fill opacity.
 * - `radial-gradient` → the SAME shape with `type: 'radial'`: Penpot supports
 *   radial gradients NATIVELY, so this is a real conversion (unlike Figma, which
 *   throws here). Endpoints default to a box-centered radial; only the stops are
 *   carried (center/radius geometry is not round-tripped in v1, matching the
 *   inbound reader); a radial that is not box-centred reports the loss as a
 *   `gradientGeometry` degrade.
 *
 * Returns the uniform {@link ConversionResult} envelope: a lossy transform (a
 * bearing carrying SHEAR penpot's axis+implied-perpendicular model can't hold)
 * still renders axis-aligned, but the loss is REPORTED as a `gradientShear`
 * {@link DegradeDetail}; surfaced through the apply path to the runtime
 * degrade-warning channel, never silently dropped.
 */
export function convertPaintToPenpot(
  paint: NeutralPaint,
): ConversionResult<Fill> {
  switch (paint.type) {
    case 'solid': {
      const { fillColor, fillOpacity } = neutralHexToPenpot(paint.color);
      return {
        value: { fillColor, fillOpacity: fillOpacity * (paint.opacity ?? 1) },
        degrades: [],
      };
    }
    case 'linear-gradient': {
      const degrades: DegradeDetail[] = [];
      let points;
      if (paint.transform) {
        // A bearing transform maps to Penpot handles via the matrix axis; a SHEAR
        // (or collapsed axis) can't survive penpot's axis+implied-perpendicular
        // model: the axis is recovered, the shear reported (never silent).
        const recovered = gradientTransformToPenpotPoints(paint.transform);
        points = recovered.points;
        if (!recovered.exact) {
          degrades.push({
            field: 'gradientShear',
            from: paint.transform,
            to: recovered.points,
            reason: 'penpot has no gradient shear; axis recovered',
          });
        }
      } else {
        points = angleToPenpotPoints(paint.angle);
      }
      return {
        value: {
          ...(paint.opacity === undefined
            ? {}
            : { fillOpacity: paint.opacity }),
          fillColorGradient: {
            type: 'linear',
            ...points,
            width: 1,
            stops: paint.stops.map(neutralStopToPenpot),
          },
        },
        degrades,
      };
    }
    case 'radial-gradient': {
      const boxCentred =
        !paint.transform &&
        paint.center.x === 0.5 &&
        paint.center.y === 0.5 &&
        paint.radius.x === 0.5 &&
        paint.radius.y === 0.5;
      return {
        value: {
          ...(paint.opacity === undefined
            ? {}
            : { fillOpacity: paint.opacity }),
          fillColorGradient: {
            type: 'radial',
            startX: 0.5,
            startY: 0.5,
            endX: 0.5,
            endY: 1,
            width: 1,
            stops: paint.stops.map(neutralStopToPenpot),
          },
        },
        degrades: boxCentred
          ? []
          : [
              {
                field: 'gradientGeometry',
                from: {
                  center: paint.center,
                  radius: paint.radius,
                  ...(paint.transform ? { transform: paint.transform } : {}),
                },
                to: { center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } },
                reason: 'penpot radial gradients are written box-centred',
              },
            ],
      };
    }
    case 'image':
      throw new Unavailable(
        'node.imageFill',
        'penpot',
        'a neutral image hash cannot reconstruct Penpot ImageData; image upload must stay explicit',
      );
    default: {
      const _never: never = paint;
      throw new Unavailable(
        'node.fill',
        'penpot',
        `unsupported paint type: ${JSON.stringify(_never)}`,
      );
    }
  }
}
