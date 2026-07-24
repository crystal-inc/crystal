import { uniformValue, perSideValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import type { CornerValues, SideValues } from '@repo/shared';
import {
  roundedRectContour,
  borderRegion,
  type CornerRadii,
  type PerCornerEllipse,
} from '../../src/geometry/borderGeometry';
import type { SubPath } from '../../src/nodes/types';
import { rectToSubPath } from '../../src/paths/conversion';

// The KAPPA quarter-arc constant — mirrored from paths/conversion.ts. The value
// is the contract, so it is pinned here explicitly.
const KAPPA = 0.5522847498;

const zeroInsets: SideValues<number> = { top: 0, right: 0, bottom: 0, left: 0 };
function uniformInsets(value: number): SideValues<number> {
  return { top: value, right: value, bottom: value, left: value };
}
function corner(rx: number, ry: number = rx): PerCornerEllipse {
  return { rx, ry };
}
function uniformRadii(r: number): CornerRadii {
  return {
    topLeft: corner(r),
    topRight: corner(r),
    bottomRight: corner(r),
    bottomLeft: corner(r),
  };
}
const zeroRadii = uniformRadii(0);

describe('roundedRectContour', () => {
  it('zero radius + zero inset ⇒ the 4 straight vertices of rectToSubPath', () => {
    const sub = roundedRectContour({
      width: 100,
      height: 60,
      cornerRadii: zeroRadii,
      insets: zeroInsets,
    });

    expect(sub.closed).toBe(true);
    expect(sub.vertices).toEqual(rectToSubPath({ x: 0, y: 0, width: 100, height: 60 }).vertices);
  });

  it('uniform circular radius, zero insets ⇒ 8 vertices with r-offset tangents + r*KAPPA handles', () => {
    const r = 12;
    const sub = roundedRectContour({
      width: 100,
      height: 60,
      cornerRadii: uniformRadii(r),
      insets: zeroInsets,
    });

    expect(sub.vertices).toHaveLength(8);

    // top-left corner: left-edge tangent first, then top-edge tangent (clockwise).
    const leftTangent = sub.vertices[0]!;
    expect(leftTangent.x).toBeCloseTo(0);
    expect(leftTangent.y).toBeCloseTo(r); // distance r down the left edge
    expect(leftTangent.vertexType).toBe('asymmetric');
    expect(leftTangent.handleIn).toBeNull(); // straight segment from bottom-left
    expect(leftTangent.handleOut).not.toBeNull();
    expect(Math.hypot(leftTangent.handleOut!.x, leftTangent.handleOut!.y)).toBeCloseTo(r * KAPPA);

    const topTangent = sub.vertices[1]!;
    expect(topTangent.x).toBeCloseTo(r); // distance r along the top edge
    expect(topTangent.y).toBeCloseTo(0);
    expect(topTangent.handleOut).toBeNull(); // straight segment to top-right
    expect(topTangent.handleIn).not.toBeNull();
    expect(Math.hypot(topTangent.handleIn!.x, topTangent.handleIn!.y)).toBeCloseTo(r * KAPPA);
  });

  it('positive uniform inset shrinks the working rect to [i, w-i]×[i, h-i]', () => {
    const i = 8;
    const r = 10;
    const sub = roundedRectContour({
      width: 100,
      height: 60,
      cornerRadii: uniformRadii(r),
      insets: uniformInsets(i),
    });

    // top-left left-edge tangent moved inward by i on both axes: (L, T+r) = (8, 18).
    expect(sub.vertices[0]!.x).toBeCloseTo(i);
    expect(sub.vertices[0]!.y).toBeCloseTo(i + r);
    // top-left top-edge tangent: (L+r, T) = (18, 8).
    expect(sub.vertices[1]!.x).toBeCloseTo(i + r);
    expect(sub.vertices[1]!.y).toBeCloseTo(i);
  });

  it('negative uniform inset grows the working rect outward by e', () => {
    const e = 5;
    const r = 10;
    const sub = roundedRectContour({
      width: 100,
      height: 60,
      cornerRadii: uniformRadii(r),
      insets: uniformInsets(-e),
    });

    // working rect is [-5, 105]×[-5, 65]; tl left-edge tangent = (L, T+r) = (-5, 5).
    expect(sub.vertices[0]!.x).toBeCloseTo(-e);
    expect(sub.vertices[0]!.y).toBeCloseTo(-e + r);
    // tl top-edge tangent = (L+r, T) = (5, -5).
    expect(sub.vertices[1]!.x).toBeCloseTo(-e + r);
    expect(sub.vertices[1]!.y).toBeCloseTo(-e);
  });

  it('radius larger than half the (post-inset) side is CLAMPED — no vertex crosses the box center', () => {
    const sub = roundedRectContour({
      width: 100,
      height: 60,
      cornerRadii: uniformRadii(1000),
      insets: zeroInsets,
    });

    const halfW = 50;
    const halfH = 30;
    for (const v of sub.vertices) {
      expect(v.x).toBeGreaterThanOrEqual(-1e-9);
      expect(v.x).toBeLessThanOrEqual(100 + 1e-9);
      expect(v.y).toBeGreaterThanOrEqual(-1e-9);
      expect(v.y).toBeLessThanOrEqual(60 + 1e-9);
    }
    // clamp: rx → halfW, ry → halfH. tl left tangent y sits at halfH; top tangent x at halfW.
    expect(sub.vertices[0]!.y).toBeCloseTo(halfH);
    expect(sub.vertices[1]!.x).toBeCloseTo(halfW);
  });

  it('elliptical corner rx≠ry ⇒ horizontal handle uses rx*KAPPA, vertical uses ry*KAPPA', () => {
    const radii: CornerRadii = {
      topLeft: corner(20, 8),
      topRight: corner(0, 0),
      bottomRight: corner(0, 0),
      bottomLeft: corner(0, 0),
    };
    const sub = roundedRectContour({
      width: 200,
      height: 100,
      cornerRadii: radii,
      insets: zeroInsets,
    });

    // tl left-edge tangent: (0, ry) = (0, 8), vertical handleOut of magnitude ry*KAPPA.
    const leftTangent = sub.vertices[0]!;
    expect(leftTangent.x).toBeCloseTo(0);
    expect(leftTangent.y).toBeCloseTo(8);
    expect(leftTangent.handleOut!.x).toBeCloseTo(0);
    expect(Math.abs(leftTangent.handleOut!.y)).toBeCloseTo(8 * KAPPA);

    // tl top-edge tangent: (rx, 0) = (20, 0), horizontal handleIn of magnitude rx*KAPPA.
    const topTangent = sub.vertices[1]!;
    expect(topTangent.x).toBeCloseTo(20);
    expect(topTangent.y).toBeCloseTo(0);
    expect(Math.abs(topTangent.handleIn!.x)).toBeCloseTo(20 * KAPPA);
    expect(topTangent.handleIn!.y).toBeCloseTo(0);
  });

  it('a corner clamped to rx=ry=0 collapses to a single sharp straight vertex', () => {
    const radii: CornerRadii = {
      topLeft: corner(0, 0),
      topRight: corner(10),
      bottomRight: corner(10),
      bottomLeft: corner(10),
    };
    const sub = roundedRectContour({
      width: 100,
      height: 100,
      cornerRadii: radii,
      insets: zeroInsets,
    });

    // tl → 1 vertex, the other three rounded corners → 2 each = 7 total.
    expect(sub.vertices).toHaveLength(7);

    const sharp = sub.vertices[0]!;
    expect(sharp.vertexType).toBe('straight');
    expect(sharp.x).toBeCloseTo(0);
    expect(sharp.y).toBeCloseTo(0);
    expect(sharp.handleIn).toBeNull();
    expect(sharp.handleOut).toBeNull();
  });
});

// -- borderRegion: alignment split + CSS elliptical inner corners -------------

/** Per-corner scalar (circular) radii — the rect's own corner radii. */
function scalarRadii(r: number): CornerValues<number> {
  return { topLeft: r, topRight: r, bottomRight: r, bottomLeft: r };
}

interface BBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Axis-aligned bounds over a contour's anchor vertices. */
function boundsOf(sub: SubPath): BBox {
  const xs = sub.vertices.map((v) => v.x);
  const ys = sub.vertices.map((v) => v.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

/**
 * Read back the per-corner (rx, ry) of a fully-rounded (8-vertex) inner contour
 * whose working rect is `[L..R]×[T..B]`. Clockwise from top-left, each corner
 * emits two edge-tangent vertices, so the radii fall straight out of the
 * tangent-point offsets from the corner.
 */
function innerCornerRadii(inner: SubPath, L: number, T: number, R: number, B: number) {
  const v = inner.vertices;
  return {
    topLeft: { rx: v[1]!.x - L, ry: v[0]!.y - T },
    topRight: { rx: R - v[2]!.x, ry: v[3]!.y - T },
    bottomRight: { rx: R - v[5]!.x, ry: B - v[4]!.y },
    bottomLeft: { rx: v[6]!.x - L, ry: B - v[7]!.y },
  };
}

describe('borderRegion', () => {
  it('uniform center, radius 0 ⇒ concentric outer/inner boxes, byte-equal to all-equal per-side', () => {
    const box = { width: 100, height: 60 };
    const uni = borderRegion(box, scalarRadii(0), uniformValue(8), 'center');
    expect(uni).toHaveLength(2);

    const [outer, inner] = uni;
    // center → outward 4, inward 4. Outer box grows by 4, inner box shrinks by 4.
    const ob = boundsOf(outer!);
    expect(ob.minX).toBeCloseTo(-4);
    expect(ob.maxX).toBeCloseTo(104);
    expect(ob.minY).toBeCloseTo(-4);
    expect(ob.maxY).toBeCloseTo(64);

    const ib = boundsOf(inner!);
    expect(ib.minX).toBeCloseTo(4);
    expect(ib.maxX).toBeCloseTo(96);
    expect(ib.minY).toBeCloseTo(4);
    expect(ib.maxY).toBeCloseTo(56);

    // A uniform weight and an all-equal per-side weight are the SAME border.
    const per = borderRegion(
      box,
      scalarRadii(0),
      perSideValue({ top: 8, right: 8, bottom: 8, left: 8 }),
      'center',
    );
    expect(per).toEqual(uni);
  });

  it('inside ⇒ outer at the box edge, inner in by w', () => {
    const box = { width: 100, height: 60 };
    const [outer, inner] = borderRegion(box, scalarRadii(0), uniformValue(10), 'inside');

    const ob = boundsOf(outer!);
    expect(ob.minX).toBeCloseTo(0);
    expect(ob.maxX).toBeCloseTo(100);
    expect(ob.minY).toBeCloseTo(0);
    expect(ob.maxY).toBeCloseTo(60);

    const ib = boundsOf(inner!);
    expect(ib.minX).toBeCloseTo(10);
    expect(ib.maxX).toBeCloseTo(90);
    expect(ib.minY).toBeCloseTo(10);
    expect(ib.maxY).toBeCloseTo(50);
  });

  it('outside ⇒ outer out by w, inner at the box edge', () => {
    const box = { width: 100, height: 60 };
    const [outer, inner] = borderRegion(box, scalarRadii(0), uniformValue(10), 'outside');

    const ob = boundsOf(outer!);
    expect(ob.minX).toBeCloseTo(-10);
    expect(ob.maxX).toBeCloseTo(110);
    expect(ob.minY).toBeCloseTo(-10);
    expect(ob.maxY).toBeCloseTo(70);

    const ib = boundsOf(inner!);
    expect(ib.minX).toBeCloseTo(0);
    expect(ib.maxX).toBeCloseTo(100);
    expect(ib.minY).toBeCloseTo(0);
    expect(ib.maxY).toBeCloseTo(60);
  });

  it('sharp corners (radius 0) stay SHARP under an outward stroke — not rounded by the stroke width', () => {
    // A 0-radius corner must miter, never round to the stroke width. The outer
    // contour of a sharp rect + outside stroke is a plain expanded rect (4
    // straight vertices), not an 8-vertex rounded rect.
    const box = { width: 100, height: 60 };
    const [outer] = borderRegion(box, scalarRadii(0), uniformValue(8), 'outside');
    expect(outer!.vertices).toHaveLength(4);
    expect(outer!.vertices.every((v) => v.vertexType === 'straight')).toBe(true);
    expect(outer!.vertices.map((v) => [v.x, v.y])).toEqual([
      [-8, -8],
      [108, -8],
      [108, 68],
      [-8, 68],
    ]);
  });

  it('per-side inside ⇒ inner corners are CSS ellipses (rx from horiz side, ry from vert side)', () => {
    const box = { width: 200, height: 120 };
    const weight = perSideValue({ top: 10, right: 2, bottom: 4, left: 6 });
    const [, inner] = borderRegion(box, scalarRadii(8), weight, 'inside');

    // Inside → the inner contour is inset by each side's full width.
    const L = 6; // left
    const T = 10; // top
    const R = 200 - 2; // width - right
    const B = 120 - 4; // height - bottom

    // All four corners keep a non-zero rx OR ry, so 8 tangent vertices.
    expect(inner!.vertices).toHaveLength(8);

    const got = innerCornerRadii(inner!, L, T, R, B);
    // tl: rx = 8 - left(6) = 2 ; ry = 8 - top(10) = -2 → 0
    expect(got.topLeft.rx).toBeCloseTo(2);
    expect(got.topLeft.ry).toBeCloseTo(0);
    // tr: rx = 8 - right(2) = 6 ; ry = 8 - top(10) = -2 → 0
    expect(got.topRight.rx).toBeCloseTo(6);
    expect(got.topRight.ry).toBeCloseTo(0);
    // br: rx = 8 - right(2) = 6 ; ry = 8 - bottom(4) = 4
    expect(got.bottomRight.rx).toBeCloseTo(6);
    expect(got.bottomRight.ry).toBeCloseTo(4);
    // bl: rx = 8 - left(6) = 2 ; ry = 8 - bottom(4) = 4
    expect(got.bottomLeft.rx).toBeCloseTo(2);
    expect(got.bottomLeft.ry).toBeCloseTo(4);
  });

  it('a zero-width side leaves the outer and inner edges coincident (no border there)', () => {
    const box = { width: 100, height: 60 };
    const weight = perSideValue({ top: 0, right: 8, bottom: 8, left: 8 });
    const [outer, inner] = borderRegion(box, scalarRadii(0), weight, 'inside');

    expect(outer!.closed).toBe(true);
    expect(inner!.closed).toBe(true);

    const ob = boundsOf(outer!);
    const ib = boundsOf(inner!);
    // top: inset 0 on both ⇒ edges coincide at y = 0.
    expect(ob.minY).toBeCloseTo(0);
    expect(ib.minY).toBeCloseTo(0);
    // bottom: inner inset by 8 ⇒ edges diverge (60 vs 52).
    expect(ob.maxY).toBeCloseTo(60);
    expect(ib.maxY).toBeCloseTo(52);
  });

  it('all sides zero ⇒ [] (the stroke paints nothing)', () => {
    const box = { width: 100, height: 60 };
    expect(borderRegion(box, scalarRadii(4), uniformValue(0), 'center')).toEqual([]);
    expect(
      borderRegion(
        box,
        scalarRadii(4),
        perSideValue({ top: 0, right: 0, bottom: 0, left: 0 }),
        'inside',
      ),
    ).toEqual([]);
  });
});
