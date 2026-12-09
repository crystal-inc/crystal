/**
 * Golden (deterministic, example-based) contours for the radial-shape kernel.
 *
 * Coordinates are the NORMALIZED [0,1]×[0,1] box space (top-left origin,
 * y-down), matching `rectToSubPath` / `ellipseToSubPath`. The contour begins at
 * the top and walks clockwise (screen space); the first outer vertex is
 * top-facing at x = 0.5.
 */
import { describe, expect, it } from 'vitest';
import {
  radialShapePoints,
  buildRadialContour,
  DEFAULT_STAR_INNER_RATIO,
} from '../../src/geometry/radialShape';

function expectPointsClose(
  actual: ReadonlyArray<{ x: number; y: number }>,
  expected: ReadonlyArray<[number, number]>,
  digits = 6,
): void {
  expect(actual.length).toBe(expected.length);
  actual.forEach((p, i) => {
    expect(p.x).toBeCloseTo(expected[i]![0], digits);
    expect(p.y).toBeCloseTo(expected[i]![1], digits);
  });
}

describe('radialShapePoints — polygon goldens', () => {
  it('triangle (3): top apex, clockwise base', () => {
    expectPointsClose(radialShapePoints({ pointCount: 3 })!, [
      [0.5, 0],
      [1, 1],
      [0, 1],
    ]);
  });

  it('square (4): diamond inscribed, first vertex at top', () => {
    expectPointsClose(radialShapePoints({ pointCount: 4 })!, [
      [0.5, 0],
      [1, 0.5],
      [0.5, 1],
      [0, 0.5],
    ]);
  });

  it('hexagon (6): pointy-top, fills the box', () => {
    expectPointsClose(radialShapePoints({ pointCount: 6 })!, [
      [0.5, 0],
      [1, 0.25],
      [1, 0.75],
      [0.5, 1],
      [0, 0.75],
      [0, 0.25],
    ]);
  });
});

describe('radialShapePoints — star goldens', () => {
  it('5-point default star (ratio 0.382): 10 interleaved vertices', () => {
    const pts = radialShapePoints({
      pointCount: 5,
      innerRatio: DEFAULT_STAR_INNER_RATIO,
    })!;
    expect(pts.length).toBe(10);
    // outer_0 — top apex.
    expect(pts[0]!.x).toBeCloseTo(0.5, 6);
    expect(pts[0]!.y).toBeCloseTo(0, 6);
    // outer_1 — right-most extent (normalized x = 1).
    expect(pts[2]!.x).toBeCloseTo(1, 6);
    expect(pts[2]!.y).toBeCloseTo(0.381966, 5);
    // outer_2 — lower extent (normalized y = 1).
    expect(pts[4]!.x).toBeCloseTo(0.809017, 5);
    expect(pts[4]!.y).toBeCloseTo(1, 6);
    // inner_2 — bottom-of-arm on the vertical axis.
    expect(pts[5]!.x).toBeCloseTo(0.5, 6);
    expect(pts[5]!.y).toBeCloseTo(0.763951, 5);
  });

  it('ratio 0: inner vertices collapse to the normalized centre', () => {
    const pts = radialShapePoints({ pointCount: 5, innerRatio: 0 })!;
    expect(pts.length).toBe(10);
    // Even indices are outer (pentagon), odd indices are inner (collapsed).
    expect(pts[0]!.x).toBeCloseTo(0.5, 6);
    expect(pts[0]!.y).toBeCloseTo(0, 6);
    for (const i of [1, 3, 5, 7, 9]) {
      expect(pts[i]!.x).toBeCloseTo(0.5, 6);
      expect(pts[i]!.y).toBeCloseTo(0.552786, 5);
    }
  });

  it('ratio 1: a star degenerates to the equivalent 2N-gon', () => {
    const star = radialShapePoints({ pointCount: 5, innerRatio: 1 })!;
    const decagon = radialShapePoints({ pointCount: 10 })!;
    expect(star.length).toBe(10);
    expect(decagon.length).toBe(10);
    star.forEach((p, i) => {
      expect(p.x).toBeCloseTo(decagon[i]!.x, 9);
      expect(p.y).toBeCloseTo(decagon[i]!.y, 9);
    });
  });
});

describe('buildRadialContour — scaled box space', () => {
  it('triangle scaled to a 200×100 box, sharp corners', () => {
    const sub = buildRadialContour({ pointCount: 3, width: 200, height: 100 })!;
    expect(sub.closed).toBe(true);
    expectPointsClose(sub.vertices, [
      [100, 0],
      [200, 100],
      [0, 100],
    ]);
    for (const v of sub.vertices) {
      expect(v.vertexType).toBe('straight');
      expect(v.handleIn).toBeNull();
      expect(v.handleOut).toBeNull();
    }
  });

  it('rounds corners when a radius is given (adds bezier handles)', () => {
    const sub = buildRadialContour({
      pointCount: 4,
      width: 100,
      height: 100,
      cornerRadius: 10,
    })!;
    expect(sub.closed).toBe(true);
    // Each of the 4 sharp corners becomes two tangent anchors ⇒ 8 vertices.
    expect(sub.vertices.length).toBe(8);
    // At least one anchor carries a curve handle.
    expect(
      sub.vertices.some((v) => v.handleIn !== null || v.handleOut !== null),
    ).toBe(true);
  });

  it('returns null for an out-of-range point count', () => {
    expect(
      buildRadialContour({ pointCount: 2, width: 100, height: 100 }),
    ).toBeNull();
    expect(
      buildRadialContour({ pointCount: 61, width: 100, height: 100 }),
    ).toBeNull();
  });
});
