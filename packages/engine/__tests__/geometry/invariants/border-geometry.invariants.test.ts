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
 *         exactly the [outer, inner] pair;
 *   I-B6: an inside-aligned border's OUTER contour is the fill's own silhouette
 *         — every corner exactly the radius the corner kernel draws it with, at
 *         every radius, however the four of them divide their edges.
 */
import { uniformValue, perSideValue } from '@repo/shared';
import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import { borderRegion } from '../../../src/geometry/borderGeometry';
import { contourCornerRadii } from '../../../src/geometry/cornerKernel';
import {
  arbBorderCase,
  arbStrokeWidth,
  arbSideWidths,
  radiiFromCase,
  allWidthsZero,
  flattenContour,
  hasProperSelfIntersection,
  pointsFinite,
  handlesFinite,
} from './_borderArbitraries';
import { cornerReaches, sameLength } from '../_borderReadback';

describe('borderRegion invariants', () => {
  it.prop([arbBorderCase])(
    'I-B1/I-B2/I-B3: finite, closed, non-self-crossing contours (arcs flattened)',
    (c) => {
      const region = borderRegion(
        { width: c.width, height: c.height },
        radiiFromCase(c),
        perSideValue(c.widths),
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
      const uni = borderRegion(box, radii, uniformValue(value), c.position);
      const per = borderRegion(
        box,
        radii,
        perSideValue({ top: value, right: value, bottom: value, left: value }),
        c.position,
      );
      expect(per).toEqual(uni);
    },
  );

  it.prop([arbBorderCase, arbSideWidths])(
    'I-B6: an inside border traces the corner the fill is drawn with',
    (c, widths) => {
      // `inside` puts the whole stroke within the box, so the outer contour IS
      // the shape's own silhouette and must turn exactly where the fill turns.
      // The expected corner is asked of the kernel rather than restated here.
      if (allWidthsZero(widths)) return;
      const box = { width: c.width, height: c.height };
      const radii = radiiFromCase(c);
      const [outer] = borderRegion(box, radii, perSideValue(widths), 'inside');

      const [topLeft = 0, topRight = 0, bottomRight = 0, bottomLeft = 0] =
        contourCornerRadii(
          [
            { x: 0, y: 0 },
            { x: box.width, y: 0 },
            { x: box.width, y: box.height },
            { x: 0, y: box.height },
          ],
          [radii.topLeft, radii.topRight, radii.bottomRight, radii.bottomLeft],
        );

      // Read off the contour's own vertices rather than rebuilt and compared:
      // a contour checked against another call of the same builder would agree
      // with itself however that builder divided its edges.
      const drawn = cornerReaches(outer!, 0, 0, box.width, box.height);
      const expected = {
        topLeft,
        topRight,
        bottomRight,
        bottomLeft,
      };
      for (const key of [
        'topLeft',
        'topRight',
        'bottomRight',
        'bottomLeft',
      ] as const) {
        // A round corner reaches the same distance on both axes.
        expect(sameLength(drawn[key].rx, expected[key])).toBe(true);
        expect(sameLength(drawn[key].ry, expected[key])).toBe(true);
      }
    },
  );
});
