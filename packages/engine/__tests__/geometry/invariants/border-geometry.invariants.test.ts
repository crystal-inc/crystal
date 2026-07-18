/**
 * Property-based invariants for `borderRegion` — the per-side stroke border.
 *
 *   I-B1: every contour vertex + handle is finite;
 *   I-B2: every returned contour is closed;
 *   I-B3: every returned contour is free of PROPER self-intersection once its
 *         cubic corner arcs are flattened to a dense polyline (an anchor-only
 *         check is blind to arc bulge — see the I-R8 note);
 *   I-B4: a uniform weight and an all-equal per-side weight produce byte-equal
 *         contours for any box / radii / alignment;
 *   I-B5: an all-zero weight paints nothing ([]); any non-zero weight yields
 *         exactly the [outer, inner] pair.
 */
import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import { uniformStrokeWeight, perSideStrokeWeight } from '@repo/paint';
import { borderRegion } from '../../../src/geometry/borderGeometry';
import {
  arbBorderCase,
  arbStrokeWidth,
  radiiFromCase,
  allWidthsZero,
  flattenContour,
  hasProperSelfIntersection,
  pointsFinite,
  handlesFinite,
} from './_borderArbitraries';

describe('borderRegion invariants', () => {
  it.prop([arbBorderCase])(
    'I-B1/I-B2/I-B3: finite, closed, non-self-crossing contours (arcs flattened)',
    (c) => {
      const region = borderRegion(
        { width: c.width, height: c.height },
        radiiFromCase(c),
        perSideStrokeWeight(c.widths),
        c.position,
      );

      // I-B5: an all-zero weight paints nothing; otherwise exactly two contours.
      if (allWidthsZero(c.widths)) {
        expect(region).toEqual([]);
        return;
      }
      expect(region).toHaveLength(2);

      for (const contour of region) {
        expect(contour.closed).toBe(true); // I-B2
        expect(handlesFinite(contour.vertices)).toBe(true); // I-B1
        const flat = flattenContour(contour);
        expect(pointsFinite(flat)).toBe(true); // I-B1
        expect(hasProperSelfIntersection(flat)).toBe(false); // I-B3
      }
    },
  );

  it.prop([arbBorderCase, arbStrokeWidth])(
    'I-B4: uniform weight ≡ all-equal per-side weight',
    (c, value) => {
      const box = { width: c.width, height: c.height };
      const radii = radiiFromCase(c);
      const uni = borderRegion(box, radii, uniformStrokeWeight(value), c.position);
      const per = borderRegion(
        box,
        radii,
        perSideStrokeWeight({ top: value, right: value, bottom: value, left: value }),
        c.position,
      );
      expect(per).toEqual(uni);
    },
  );
});
