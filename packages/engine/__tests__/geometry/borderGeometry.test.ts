import { uniformValue, perSideValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import type { CornerValues, SideValues } from '@repo/shared';
import {
  roundedRectContour,
  borderRegion,
  type CornerRadii,
  type PerCornerEllipse,
} from '../../src/geometry/borderGeometry';
import { contourCornerRadii } from '../../src/geometry/cornerKernel';
import { cornerReaches } from './_borderReadback';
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
    expect(sub.vertices).toEqual(
      rectToSubPath({ x: 0, y: 0, width: 100, height: 60 }).vertices,
    );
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
    expect(
      Math.hypot(leftTangent.handleOut!.x, leftTangent.handleOut!.y),
    ).toBeCloseTo(r * KAPPA);

    const topTangent = sub.vertices[1]!;
    expect(topTangent.x).toBeCloseTo(r); // distance r along the top edge
    expect(topTangent.y).toBeCloseTo(0);
    expect(topTangent.handleOut).toBeNull(); // straight segment to top-right
    expect(topTangent.handleIn).not.toBeNull();
    expect(
      Math.hypot(topTangent.handleIn!.x, topTangent.handleIn!.y),
    ).toBeCloseTo(r * KAPPA);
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

// -- the shared edge budget: a border turns where its fill turns --------------

/** The box's four corner points, clockwise from the top-left. */
function boxRing(width: number, height: number) {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
}

/**
 * The radius the FILL gives each corner. Asked of the corner kernel rather than
 * worked out here, because working it out here would be a second statement of
 * the very rule the border is being pinned to.
 */
function fillRadii(width: number, height: number, radii: readonly number[]) {
  return contourCornerRadii(boxRing(width, height), radii);
}

describe('roundedRectContour edge budget', () => {
  it('a corner whose neighbour asks nothing takes the WHOLE edge, as the fill does', () => {
    // Measured: 100 wide × 300 tall, radius 100 on the top-left corner
    // only. The fill sweeps a full quarter circle across the whole top edge; the
    // border used to turn at the halfway point, 50 across, and the two visibly
    // parted company.
    const width = 100;
    const height = 300;
    const [fillTopLeft] = fillRadii(width, height, [100, 0, 0, 0]);
    expect(fillTopLeft).toBe(100);

    const sub = roundedRectContour({
      width,
      height,
      cornerRadii: {
        topLeft: corner(100),
        topRight: corner(0),
        bottomRight: corner(0),
        bottomLeft: corner(0),
      },
      insets: zeroInsets,
    });

    // The top-left corner's top-edge tangent sits `rx` along the top edge.
    expect(sub.vertices[1]!.x).toBe(fillTopLeft);
    expect(sub.vertices[1]!.x).toBe(100);
    // …and its left-edge tangent `ry` down the left edge, which always fitted.
    expect(sub.vertices[0]!.y).toBe(100);
  });

  it('two corners over-asking one edge split it in proportion and meet at most exactly', () => {
    // 100 wide: the top-left asks 3× what the top-right does, so the top edge
    // divides 75 / 25 and the two tangents land on the same point.
    const sub = roundedRectContour({
      width: 100,
      height: 300,
      cornerRadii: {
        topLeft: corner(300),
        topRight: corner(100),
        bottomRight: corner(0),
        bottomLeft: corner(0),
      },
      insets: zeroInsets,
    });

    expect(fillRadii(100, 300, [300, 100, 0, 0]).slice(0, 2)).toEqual([75, 25]);
    expect(sub.vertices[1]!.x).toBe(75); // top-left's reach along the top edge
    expect(sub.vertices[2]!.x).toBe(75); // top-right's, measured back from 100
  });

  it("a corner's HORIZONTAL reach is budgeted on its horizontal edge alone", () => {
    // 300 × 100, top-left elliptical (rx 200, ry 50), every other corner sharp.
    // The top edge is 300 long and the top-right asks nothing of it, so rx = 200
    // fits comfortably — the much shorter vertical edge must not cut it down.
    const sub = roundedRectContour({
      width: 300,
      height: 100,
      cornerRadii: {
        topLeft: { rx: 200, ry: 50 },
        topRight: corner(0),
        bottomRight: corner(0),
        bottomLeft: corner(0),
      },
      insets: zeroInsets,
    });

    expect(sub.vertices[0]!.y).toBe(50); // ry, down the 100-long left edge
    expect(sub.vertices[1]!.x).toBe(200); // rx, along the 300-long top edge
  });

  it('the sharing is decided on the INSET working rect, not on the box', () => {
    // 100 × 300 inset by 8 left / 4 right: the working top span is 88, and a
    // lone top-left corner asking 92 gets all 88 of it — not 44.
    const sub = roundedRectContour({
      width: 100,
      height: 300,
      cornerRadii: {
        topLeft: corner(92),
        topRight: corner(0),
        bottomRight: corner(0),
        bottomLeft: corner(0),
      },
      insets: { top: 10, right: 4, bottom: 6, left: 8 },
    });

    expect(sub.vertices[1]!.x).toBe(8 + 88); // L + the whole working top span
  });

  it('radii that already fit come back EXACTLY as asked', () => {
    // "Fits" is the shared rule's own reading: the two corners of an edge want
    // no more between them than the edge is long. Every one of these is
    // asymmetric, and none of them may be reduced by so much as an ulp.
    const cases: ReadonlyArray<{
      width: number;
      height: number;
      radii: CornerRadii;
    }> = [
      { width: 100, height: 60, radii: uniformRadii(12) },
      {
        width: 100,
        height: 100,
        radii: {
          topLeft: corner(60),
          topRight: corner(30),
          bottomRight: corner(10),
          bottomLeft: corner(20),
        },
      },
      {
        width: 200,
        height: 120,
        radii: {
          topLeft: { rx: 150, ry: 20 },
          topRight: { rx: 40, ry: 90 },
          bottomRight: { rx: 30, ry: 25 },
          bottomLeft: { rx: 70, ry: 5 },
        },
      },
      {
        // Exactly filling both spans on every edge: the knife edge of "fits".
        width: 100,
        height: 100,
        radii: {
          topLeft: { rx: 30, ry: 70 },
          topRight: { rx: 70, ry: 30 },
          bottomRight: { rx: 30, ry: 70 },
          bottomLeft: { rx: 70, ry: 30 },
        },
      },
    ];

    for (const { width, height, radii } of cases) {
      const sub = roundedRectContour({
        width,
        height,
        cornerRadii: radii,
        insets: zeroInsets,
      });
      expect(sub.vertices).toHaveLength(8);
      const got = cornerReaches(sub, 0, 0, width, height);
      expect(got).toEqual({
        topLeft: { ...radii.topLeft },
        topRight: { ...radii.topRight },
        bottomRight: { ...radii.bottomRight },
        bottomLeft: { ...radii.bottomLeft },
      });
    }
  });

  it('a negative or non-finite reach reads as sharp, as the kernel reads it', () => {
    // `Infinity` reads as 0 rather than saturating to the edge — a deliberate
    // change of contract, and the reading the kernel already applies to a
    // node's own radius, so an unmeasurable request leaves the fill and the
    // border with the same sharp corner instead of two different ones.
    const sub = roundedRectContour({
      width: 100,
      height: 100,
      cornerRadii: {
        topLeft: { rx: Number.NaN, ry: -5 },
        topRight: corner(10),
        bottomRight: corner(10),
        bottomLeft: {
          rx: Number.POSITIVE_INFINITY,
          ry: Number.POSITIVE_INFINITY,
        },
      },
      insets: zeroInsets,
    });

    const sharpBottomLeft = sub.vertices[sub.vertices.length - 1]!;
    expect(sharpBottomLeft.vertexType).toBe('straight');
    expect([sharpBottomLeft.x, sharpBottomLeft.y]).toEqual([0, 100]);

    expect(sub.vertices[0]!.vertexType).toBe('straight');
    expect(sub.vertices[0]!.x).toBe(0);
    expect(sub.vertices[0]!.y).toBe(0);
    // …and the neighbours it asks nothing of are unharmed.
    expect(
      sub.vertices.every((v) => Number.isFinite(v.x) && Number.isFinite(v.y)),
    ).toBe(true);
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
    const [outer, inner] = borderRegion(
      box,
      scalarRadii(0),
      uniformValue(10),
      'inside',
    );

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
    const [outer, inner] = borderRegion(
      box,
      scalarRadii(0),
      uniformValue(10),
      'outside',
    );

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
    const [outer] = borderRegion(
      box,
      scalarRadii(0),
      uniformValue(8),
      'outside',
    );
    expect(outer!.vertices).toHaveLength(4);
    expect(outer!.vertices.every((v) => v.vertexType === 'straight')).toBe(
      true,
    );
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

    const got = cornerReaches(inner!, L, T, R, B);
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

  it('a per-side border traces the same corner its fill is drawn with', () => {
    // The reproduction end to end: 100 × 300, radius 100 on the top-left
    // corner only, and a PER-SIDE stroke — which is what makes this a border
    // ring rather than an ordinary outline. The fill sweeps a quarter circle
    // across the whole top edge; the border must turn in the same place.
    const box = { width: 100, height: 300 };
    const radii = { topLeft: 100, topRight: 0, bottomRight: 0, bottomLeft: 0 };
    const weight = perSideValue({ top: 10, right: 4, bottom: 6, left: 8 });
    const [outer, inner] = borderRegion(box, radii, weight, 'inside');

    const [fillTopLeft] = fillRadii(box.width, box.height, [100, 0, 0, 0]);

    // `inside` leaves the outer contour on the box itself, so it is the fill's
    // own silhouette and must turn exactly where the fill turns.
    expect(outer!.vertices[1]!.x).toBe(fillTopLeft);
    expect(outer!.vertices[1]!.x).toBe(100);

    // The inner contour is inset to [8..96] × [10..294]; the top-left asks
    // 100 - 8 = 92 of an 88-long working span its neighbour asks nothing of, so
    // it takes all 88 rather than stopping at 44.
    expect(inner!.vertices[1]!.x).toBe(96);
  });

  it('a ROUND corner the box cuts is cut for the border too, on both its edges', () => {
    // 300 wide but only 100 tall, radius 200 on the top-left. The corner is
    // round, so its one radius is bounded by BOTH edges it sits on and the
    // short left edge wins: the fill draws a circle of 100. Budgeting each axis
    // on its own edge cannot see that coupling on its own — the long top edge
    // would let rx reach 200 and the corner would come out an ellipse.
    const box = { width: 300, height: 100 };
    const weight = perSideValue({ top: 10, right: 4, bottom: 6, left: 8 });
    const [outer] = borderRegion(
      box,
      { topLeft: 200, topRight: 0, bottomRight: 0, bottomLeft: 0 },
      weight,
      'inside',
    );

    const [fillTopLeft] = fillRadii(box.width, box.height, [200, 0, 0, 0]);
    expect(fillTopLeft).toBe(100);

    // `inside` leaves the outer contour on the box, so it IS the fill's
    // silhouette: the same circle, not an ellipse reaching 200 across the top.
    expect(outer!.vertices[0]!.y).toBe(fillTopLeft); // ry down the left edge
    expect(outer!.vertices[1]!.x).toBe(fillTopLeft); // rx along the top edge
  });

  it('grows and shrinks the DRAWN corner, on every alignment', () => {
    // The same 300 × 100 box whose round corner the short edge cuts to 100.
    // Whatever the alignment does to the ring, it does it to THAT corner: the
    // outer reach is the drawn radius plus that side's outward portion and the
    // inner reach is it minus the inward portion. Reading the corner off the
    // raw 200 would put every one of these 100 out.
    const box = { width: 300, height: 100 };
    const [drawn] = fillRadii(box.width, box.height, [200, 0, 0, 0]);
    expect(drawn).toBe(100);

    const weight = perSideValue({ top: 10, right: 4, bottom: 6, left: 8 });
    const radii = { topLeft: 200, topRight: 0, bottomRight: 0, bottomLeft: 0 };

    // outside: the whole width grows the outer ring; the inner sits on the box.
    const [outsideOuter, outsideInner] = borderRegion(
      box,
      radii,
      weight,
      'outside',
    );
    expect(
      cornerReaches(outsideOuter!, -8, -10, 300 + 4, 100 + 6).topLeft,
    ).toEqual({
      rx: drawn! + 8, // left width
      ry: drawn! + 10, // top width
    });
    expect(cornerReaches(outsideInner!, 0, 0, 300, 100).topLeft).toEqual({
      rx: drawn,
      ry: drawn,
    });

    // centre: half out, half in — an elliptical corner on both rings, because
    // the per-side widths differ between the two axes.
    const [centreOuter, centreInner] = borderRegion(
      box,
      radii,
      weight,
      'center',
    );
    expect(cornerReaches(centreOuter!, -4, -5, 302, 103).topLeft).toEqual({
      rx: drawn! + 4,
      ry: drawn! + 5,
    });

    // The inner ring's own edge can be the tighter of the two, and then the
    // per-axis budget is what holds the corner inside it. This corner already
    // filled the box's 100-tall left edge, and shrinking a corner that asks
    // nothing cannot go below 0 — so the bottom-left's 3 units of inset buy no
    // headroom, and 95 does not fit the 92-tall inner ring. It takes all 92.
    expect(cornerReaches(centreInner!, 4, 5, 298, 97).topLeft).toEqual({
      rx: drawn! - 4, // 96, and the 292-wide inner top edge has room
      ry: 92, // the whole inner left edge, short of the 95 it asked
    });
  });

  it('a box with no width has no corners to trace, as its fill has none', () => {
    // A collapsed rect is a line: the kernel gives it no corner, so an outward
    // stroke miters rather than rounding its own reach into a corner the shape
    // does not have.
    const [outer] = borderRegion(
      { width: 0, height: 100 },
      { topLeft: 20, topRight: 20, bottomRight: 20, bottomLeft: 20 },
      uniformValue(10),
      'outside',
    );

    expect(outer!.vertices).toHaveLength(4);
    expect(outer!.vertices.every((v) => v.vertexType === 'straight')).toBe(
      true,
    );
  });

  it('all sides zero ⇒ [] (the stroke paints nothing)', () => {
    const box = { width: 100, height: 60 };
    expect(
      borderRegion(box, scalarRadii(4), uniformValue(0), 'center'),
    ).toEqual([]);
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
