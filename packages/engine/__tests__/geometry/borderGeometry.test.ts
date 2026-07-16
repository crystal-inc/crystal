import { describe, expect, it } from 'vitest';
import type { EdgeValues } from '@repo/shared';
import {
  roundedRectContour,
  type CornerRadii,
  type PerCornerEllipse,
} from '../../src/geometry/borderGeometry';
import { rectToSubPath } from '../../src/paths/conversion';

// The KAPPA quarter-arc constant — mirrored from paths/conversion.ts. The value
// is the contract, so it is pinned here explicitly.
const KAPPA = 0.5522847498;

const zeroInsets: EdgeValues<number> = { top: 0, right: 0, bottom: 0, left: 0 };
function uniformInsets(value: number): EdgeValues<number> {
  return { top: value, right: value, bottom: value, left: value };
}
function corner(rx: number, ry: number = rx): PerCornerEllipse {
  return { rx, ry };
}
function uniformRadii(r: number): CornerRadii {
  return { tl: corner(r), tr: corner(r), br: corner(r), bl: corner(r) };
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
      tl: corner(20, 8),
      tr: corner(0, 0),
      br: corner(0, 0),
      bl: corner(0, 0),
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
      tl: corner(0, 0),
      tr: corner(10),
      br: corner(10),
      bl: corner(10),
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
