/**
 * The generated half of the box-label placement contract.
 *
 * These assert INVARIANTS of the answer — finite, unit, outside, upright,
 * opposite, monotone — rather than recomputing the edge-selection formula as a
 * test oracle. The named angle matrix and the exact boundaries live in the
 * sibling `boxLabelPlacement.test.ts`; a case that fails here is meant to be
 * reduced to one of those before it is called fixed.
 */
import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import type { Point } from '@repo/engine/geometry';
import {
  boxLabelBounds,
  projectBoxLabelPlacement,
  resolveBoxLabelPlacement,
  resolveOppositeBoxLabelPlacement,
  type BoxLabelPlacement,
  type OrientedLabelBox,
  type ScreenBoxLabelPlacement,
} from '../../../../src/rendering/helpers/boxLabelPlacement';
import {
  edgeAlign,
  FAR_OFF_SURFACE_PAN_PX,
  gapPx,
  labelContentSize,
  offSurfacePan,
  orientedLabelBox,
  rectangularLabelBox,
  viewportState,
  visualSide,
} from '../../../invariants/_boxLabelArbitraries';

const HALF_PI = Math.PI / 2;
const TOLERANCE = 1e-6;

function outwardOffset(
  placement: ScreenBoxLabelPlacement,
  point: Point,
): number {
  return (
    (point.x - placement.anchor.x) * placement.normal.x +
    (point.y - placement.anchor.y) * placement.normal.y
  );
}

function along(placement: BoxLabelPlacement, point: Point): number {
  return point.x * placement.tangent.x + point.y * placement.tangent.y;
}

describe('box-label placement invariants', () => {
  it.prop([orientedLabelBox, visualSide, edgeAlign, gapPx])(
    'answers every valid box with finite geometry',
    (box, side, align, gap) => {
      const placement = resolveBoxLabelPlacement(box, {
        side,
        align,
        gapPx: gap,
      });

      expect(placement).not.toBeNull();
      for (const value of [
        placement!.anchor.x,
        placement!.anchor.y,
        placement!.tangent.x,
        placement!.tangent.y,
        placement!.normal.x,
        placement!.normal.y,
        placement!.angleRad,
        placement!.edgeLength,
      ]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(placement!.edgeLength).toBeGreaterThan(0);
    },
  );

  it.prop([orientedLabelBox, visualSide, edgeAlign, gapPx, viewportState])(
    'keeps the tangent and the outward normal unit length, and perpendicular, through projection',
    (box, side, align, gap, viewport) => {
      const placement = resolveBoxLabelPlacement(box, {
        side,
        align,
        gapPx: gap,
      })!;
      const screen = projectBoxLabelPlacement(placement, viewport);

      for (const resolved of [placement, screen]) {
        expect(Math.hypot(resolved.tangent.x, resolved.tangent.y)).toBeCloseTo(
          1,
          9,
        );
        expect(Math.hypot(resolved.normal.x, resolved.normal.y)).toBeCloseTo(
          1,
          9,
        );
        expect(
          resolved.tangent.x * resolved.normal.x +
            resolved.tangent.y * resolved.normal.y,
        ).toBeCloseTo(0, 9);
      }
    },
  );

  it.prop([
    orientedLabelBox,
    visualSide,
    edgeAlign,
    gapPx,
    viewportState,
    labelContentSize,
  ])(
    'paints entirely outside the chosen edge, at least the gap away',
    (box, side, align, gap, viewport, content) => {
      const placement = projectBoxLabelPlacement(
        resolveBoxLabelPlacement(box, { side, align, gapPx: gap })!,
        viewport,
      );
      const { quad, aabb } = boxLabelBounds(placement, content);

      for (const corner of quad) {
        expect(Number.isFinite(corner.x)).toBe(true);
        expect(Number.isFinite(corner.y)).toBe(true);
        expect(outwardOffset(placement, corner)).toBeGreaterThanOrEqual(
          gap - TOLERANCE,
        );
      }
      // The AABB is exactly the quad's extent — the collision broad phase.
      const xs = quad.map((p) => p.x);
      const ys = quad.map((p) => p.y);
      expect(aabb.x).toBeCloseTo(Math.min(...xs), 9);
      expect(aabb.y).toBeCloseTo(Math.min(...ys), 9);
      expect(aabb.width).toBeCloseTo(Math.max(...xs) - Math.min(...xs), 9);
      expect(aabb.height).toBeCloseTo(Math.max(...ys) - Math.min(...ys), 9);
    },
  );

  it.prop([orientedLabelBox, visualSide, edgeAlign, gapPx])(
    'never reads upside down: the angle stays in (-90°, +90°]',
    (box, side, align, gap) => {
      const placement = resolveBoxLabelPlacement(box, {
        side,
        align,
        gapPx: gap,
      })!;

      expect(placement.angleRad).toBeGreaterThan(-HALF_PI);
      expect(placement.angleRad).toBeLessThanOrEqual(HALF_PI);
    },
  );

  it.prop([orientedLabelBox, visualSide, edgeAlign, gapPx])(
    'returns a tangent the readability rule would leave alone — normalizing it again is a no-op',
    (box, side, align, gap) => {
      const placement = resolveBoxLabelPlacement(box, {
        side,
        align,
        gapPx: gap,
      })!;

      // The rule reverses a tangent pointing left, and resolves the ambiguous
      // vertical to "reading down". A tangent already past it satisfies both.
      expect(placement.tangent.x).toBeGreaterThanOrEqual(0);
      if (placement.tangent.x === 0)
        expect(placement.tangent.y).toBeGreaterThan(0);
    },
  );

  it.prop([rectangularLabelBox, visualSide, gapPx])(
    'pairs a label and its opposite on geometrically opposite edges at every rotation',
    (box, side, gap) => {
      const name = resolveBoxLabelPlacement(box, {
        side,
        align: 'start',
        gapPx: gap,
      })!;
      const paired = resolveOppositeBoxLabelPlacement(box, {
        side,
        align: 'center',
        gapPx: gap,
      })!;

      expect(paired.edgeIndex).toBe((name.edgeIndex + 2) % 4);
      // Opposite edges of a box are parallel and face away from each other.
      expect(
        name.normal.x * paired.normal.x + name.normal.y * paired.normal.y,
      ).toBeCloseTo(-1, 9);
      // Both still read the same way up — the pair is turned, not mirrored.
      expect(
        name.tangent.x * paired.tangent.x + name.tangent.y * paired.tangent.y,
      ).toBeCloseTo(1, 9);
    },
  );

  it.prop([orientedLabelBox, visualSide, gapPx, viewportState])(
    'adding pan translates the placement by the same screen delta and changes nothing else',
    (box, side, gap, viewport) => {
      const placement = resolveBoxLabelPlacement(box, {
        side,
        align: 'center',
        gapPx: gap,
      })!;
      const unpanned = projectBoxLabelPlacement(placement, {
        ...viewport,
        x: 0,
        y: 0,
      });
      const panned = projectBoxLabelPlacement(placement, viewport);

      expect(panned.anchor.x - unpanned.anchor.x).toBeCloseTo(viewport.x, 6);
      expect(panned.anchor.y - unpanned.anchor.y).toBeCloseTo(viewport.y, 6);
      expect(panned.tangent).toEqual(unpanned.tangent);
      expect(panned.normal).toEqual(unpanned.normal);
      expect(panned.angleRad).toBe(unpanned.angleRad);
      expect(panned.gapPx).toBe(unpanned.gapPx);
      expect(panned.edgeLengthPx).toBe(unpanned.edgeLengthPx);
    },
  );

  it.prop([
    orientedLabelBox,
    visualSide,
    edgeAlign,
    gapPx,
    viewportState,
    labelContentSize,
  ])(
    'scales the box with zoom while the gap and the painted shape stay CSS pixels',
    (box, side, align, gap, viewport, content) => {
      const placement = resolveBoxLabelPlacement(box, {
        side,
        align,
        gapPx: gap,
      })!;
      const screen = projectBoxLabelPlacement(placement, viewport);
      const doubled = projectBoxLabelPlacement(placement, {
        ...viewport,
        scale: viewport.scale * 2,
      });

      // The projected edge — the ellipsis budget — is the only length that zooms.
      expect(doubled.edgeLengthPx / screen.edgeLengthPx).toBeCloseTo(2, 6);
      expect(doubled.gapPx).toBe(screen.gapPx);

      // The painted shape keeps its screen size and its clearance at both zooms.
      for (const resolved of [screen, doubled]) {
        const { quad } = boxLabelBounds(resolved, content);
        const near = Math.min(...quad.map((p) => outwardOffset(resolved, p)));
        const far = Math.max(...quad.map((p) => outwardOffset(resolved, p)));
        expect(near).toBeCloseTo(gap, 6);
        expect(far - near).toBeCloseTo(content.height, 6);
        expect(
          Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y),
        ).toBeCloseTo(content.width, 6);
      }
    },
  );

  it.prop([orientedLabelBox, visualSide, gapPx])(
    'orders start, centre and end along the readable tangent, with the centre at the edge midpoint',
    (box, side, gap) => {
      const request = { side, gapPx: gap } as const;
      const start = resolveBoxLabelPlacement(box, {
        ...request,
        align: 'start',
      })!;
      const centre = resolveBoxLabelPlacement(box, {
        ...request,
        align: 'center',
      })!;
      const end = resolveBoxLabelPlacement(box, { ...request, align: 'end' })!;

      expect(start.edgeIndex).toBe(centre.edgeIndex);
      expect(centre.edgeIndex).toBe(end.edgeIndex);
      expect(along(start, start.anchor)).toBeLessThan(
        along(start, centre.anchor),
      );
      expect(along(start, centre.anchor)).toBeLessThan(
        along(start, end.anchor),
      );
      // The centre is exactly halfway between them, whichever way the edge reads.
      expect(centre.anchor.x).toBeCloseTo(
        (start.anchor.x + end.anchor.x) / 2,
        6,
      );
      expect(centre.anchor.y).toBeCloseTo(
        (start.anchor.y + end.anchor.y) / 2,
        6,
      );
      expect(
        Math.hypot(
          end.anchor.x - start.anchor.x,
          end.anchor.y - start.anchor.y,
        ),
      ).toBeCloseTo(start.edgeLength, 6);
    },
  );

  it.prop([orientedLabelBox, visualSide, edgeAlign, gapPx])(
    'answers the same box the same way every time',
    (box, side, align, gap) => {
      const first = resolveBoxLabelPlacement(box, { side, align, gapPx: gap });
      const second = resolveBoxLabelPlacement(box, { side, align, gapPx: gap });

      expect(second).toEqual(first);
    },
  );

  /**
   * THE ANTI-CLAMP GUARANTEE. A label that runs past the edge of the viewport
   * is CLIPPED there — the part still on the surface is drawn where it belongs
   * and the rest is simply not seen. It is never nudged back into view, and it
   * never stops following the canvas once it leaves.
   *
   * That is a claim about a thing NOT happening, so the way to hold it is to
   * show the placement is pure translation under a pan: pan by any amount and
   * every corner of the painted quad moves by exactly that amount, its size
   * unchanged. A clamp — any clamp, at the edge, at a margin, at some fraction
   * of the label's width — would show up here as a corner that moved by less
   * than the pan it was given.
   *
   * The pans deliberately include ones that carry the label hundreds of
   * thousands of pixels off any surface, because that is where a clamp would
   * have every reason to fire; asserting exactness only for labels still on
   * screen would be asserting the case that was never in doubt.
   *
   * The sibling pan property above stops at the anchor. This one is about the
   * whole painted rectangle, which is what a viewer would see snap.
   */
  it.prop([
    orientedLabelBox,
    visualSide,
    edgeAlign,
    gapPx,
    labelContentSize,
    viewportState,
    offSurfacePan,
  ])(
    'clips rather than clamps: a pan moves the whole painted quad by exactly that pan, however far off-surface it lands',
    (box, side, align, gap, content, viewport, pan) => {
      const placement = resolveBoxLabelPlacement(box, {
        side,
        align,
        gapPx: gap,
      })!;
      const before = boxLabelBounds(
        projectBoxLabelPlacement(placement, viewport),
        content,
      );
      const after = boxLabelBounds(
        projectBoxLabelPlacement(placement, {
          ...viewport,
          x: viewport.x + pan.x,
          y: viewport.y + pan.y,
        }),
        content,
      );

      for (let corner = 0; corner < 4; corner++) {
        expect(after.quad[corner]!.x - before.quad[corner]!.x).toBeCloseTo(
          pan.x,
          6,
        );
        expect(after.quad[corner]!.y - before.quad[corner]!.y).toBeCloseTo(
          pan.y,
          6,
        );
      }
      expect(after.aabb.x - before.aabb.x).toBeCloseTo(pan.x, 6);
      expect(after.aabb.y - before.aabb.y).toBeCloseTo(pan.y, 6);
      // Nothing was squeezed to fit, either.
      expect(after.aabb.width).toBeCloseTo(before.aabb.width, 6);
      expect(after.aabb.height).toBeCloseTo(before.aabb.height, 6);

      // And when the pan was a far one, the label really has left the surface —
      // so the exactness above is being asserted about a label no viewport can
      // show, not merely about one near the edge.
      if (
        Math.abs(pan.x) >= FAR_OFF_SURFACE_PAN_PX &&
        Math.abs(pan.y) >= FAR_OFF_SURFACE_PAN_PX
      ) {
        const surface = { width: 1920, height: 1080 };
        const clear =
          after.aabb.x + after.aabb.width < 0 ||
          after.aabb.x > surface.width ||
          after.aabb.y + after.aabb.height < 0 ||
          after.aabb.y > surface.height;
        expect(clear).toBe(true);
      }
    },
  );

  it.prop([
    fc.record({
      x: fc.double({
        min: -100,
        max: 100,
        noNaN: true,
        noDefaultInfinity: true,
      }),
      y: fc.double({
        min: -100,
        max: 100,
        noNaN: true,
        noDefaultInfinity: true,
      }),
    }),
    visualSide,
  ])('has no answer for a box with no edges', (origin, side) => {
    const collapsed: OrientedLabelBox = {
      ...origin,
      width: 0,
      height: 0,
      rotation: 0,
      skew: 0,
    };

    expect(
      resolveBoxLabelPlacement(collapsed, { side, align: 'start', gapPx: 6 }),
    ).toBeNull();
  });
});
