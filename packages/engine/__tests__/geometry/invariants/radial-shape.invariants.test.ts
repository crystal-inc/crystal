/**
 * Property-based invariants for the radial-shape geometry kernel.
 *
 * The kernel is ONE parameterized function: point count only ⇒ regular polygon;
 * point count + inner ratio ⇒ star. The contract these properties lock:
 *
 *   I-R1: every emitted coordinate is finite;
 *   I-R2: the contour bounds are normalized to fill [0,1]×[0,1] exactly;
 *   I-R3: the walk is clockwise in screen space (y-down ⇒ positive shoelace area);
 *   I-R4: the first outer vertex is top-facing (min y, horizontal centre);
 *   I-R5: the sharp contour has no proper self-intersection for any count+ratio;
 *   I-R6: point count out of the safe-integer range [3, 60] ⇒ null;
 *   I-R7: inner ratio out of the model range [0, 1] (incl. exact 0) ⇒ null / valid;
 *   I-R8: corner radius is clamped by adjacent edge lengths — the rounded
 *         contour stays finite and free of proper self-intersection for ANY
 *         requested radius, however large;
 *   I-R9: corner smoothing in [0, 1] keeps every anchor + handle coordinate finite.
 *   I-R10: every finite signed/zero box keeps anchors inside that signed box
 *          and handles finite; a smoothed corner's controls stay in the box
 *          because it leaves each straight edge along that edge; non-finite
 *          dimensions fail closed.
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import type { Point } from '../../../src/geometry/types';
import type { PathVertex } from '../../../src/nodes/types';
import {
  radialShapePoints,
  buildRadialContour,
  RADIAL_MIN_POINT_COUNT,
  RADIAL_MAX_POINT_COUNT,
} from '../../../src/geometry/radialShape';

const EPS = 1e-9;

const arbCount = fc.integer({
  min: RADIAL_MIN_POINT_COUNT,
  max: RADIAL_MAX_POINT_COUNT,
});
const arbRatio = fc.double({
  min: 0,
  max: 1,
  noNaN: true,
  noDefaultInfinity: true,
});

// -- geometry helpers (test-local, pure) -----------------------------------

/** Signed area via the shoelace formula. > 0 ⇒ clockwise in screen (y-down). */
function signedArea(pts: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function orient(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/**
 * Proper segment intersection: interiors cross transversally. Shared endpoints
 * and collinear touching (which coincident vertices — e.g. a ratio-0 star whose
 * inner points collapse to the centre — legitimately produce) do NOT count.
 */
function properlyIntersect(
  p1: Point,
  p2: Point,
  p3: Point,
  p4: Point,
): boolean {
  const d1 = orient(p3, p4, p1);
  const d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3);
  const d4 = orient(p1, p2, p4);
  return (
    ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) &&
    ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
  );
}

/** True when the closed polyline over `pts` has any proper self-crossing. */
function hasProperSelfIntersection(pts: readonly Point[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a1 = pts[i]!;
    const a2 = pts[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      // Skip adjacent edges (they share an endpoint) and the closing wrap pair.
      if (j === i || j === (i + 1) % n || (j + 1) % n === i) continue;
      const b1 = pts[j]!;
      const b2 = pts[(j + 1) % n]!;
      if (properlyIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

function allFinite(pts: readonly Point[]): boolean {
  return pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

function verticesToPoints(vertices: readonly PathVertex[]): Point[] {
  return vertices.map((v) => ({ x: v.x, y: v.y }));
}

function handlesFinite(vertices: readonly PathVertex[]): boolean {
  return vertices.every(
    (v) =>
      Number.isFinite(v.x) &&
      Number.isFinite(v.y) &&
      (v.handleIn === null ||
        (Number.isFinite(v.handleIn.x) && Number.isFinite(v.handleIn.y))) &&
      (v.handleOut === null ||
        (Number.isFinite(v.handleOut.x) && Number.isFinite(v.handleOut.y))),
  );
}

// -- I-R1 / I-R2 / I-R3 / I-R4 : the sharp normalized contour ---------------

describe('radialShapePoints invariants', () => {
  it.prop([arbCount, fc.option(arbRatio, { nil: undefined })])(
    'I-R1: every coordinate is finite',
    (pointCount, innerRatio) => {
      const pts = radialShapePoints({ pointCount, innerRatio });
      expect(pts).not.toBeNull();
      expect(allFinite(pts!)).toBe(true);
    },
  );

  it.prop([arbCount, fc.option(arbRatio, { nil: undefined })])(
    'I-R2: bounds are normalized to fill [0,1]×[0,1]',
    (pointCount, innerRatio) => {
      const pts = radialShapePoints({ pointCount, innerRatio })!;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      expect(Math.min(...xs)).toBeCloseTo(0, 9);
      expect(Math.max(...xs)).toBeCloseTo(1, 9);
      expect(Math.min(...ys)).toBeCloseTo(0, 9);
      expect(Math.max(...ys)).toBeCloseTo(1, 9);
    },
  );

  it.prop([arbCount, fc.option(arbRatio, { nil: undefined })])(
    'I-R3: winding is clockwise in screen space (positive shoelace area)',
    (pointCount, innerRatio) => {
      const pts = radialShapePoints({ pointCount, innerRatio })!;
      // A ratio-0 star has zero-width arms (inner points at the centre); its
      // signed area can be 0, but it is never negative (never CCW).
      expect(signedArea(pts)).toBeGreaterThanOrEqual(-EPS);
      if (innerRatio === undefined || innerRatio > 1e-6) {
        expect(signedArea(pts)).toBeGreaterThan(EPS);
      }
    },
  );

  it.prop([arbCount, fc.option(arbRatio, { nil: undefined })])(
    'I-R4: the first outer vertex is top-facing (min y, horizontal centre)',
    (pointCount, innerRatio) => {
      const pts = radialShapePoints({ pointCount, innerRatio })!;
      const first = pts[0]!;
      const minY = Math.min(...pts.map((p) => p.y));
      expect(first.y).toBeCloseTo(minY, 9);
      expect(first.y).toBeCloseTo(0, 9);
      expect(first.x).toBeCloseTo(0.5, 9);
    },
  );

  it.prop([arbCount, fc.option(arbRatio, { nil: undefined })])(
    'I-R5: the sharp contour has no proper self-intersection',
    (pointCount, innerRatio) => {
      const pts = radialShapePoints({ pointCount, innerRatio })!;
      expect(hasProperSelfIntersection(pts)).toBe(false);
    },
  );

  it.prop([arbCount])(
    'polygon (no ratio) has exactly pointCount vertices',
    (pointCount) => {
      expect(radialShapePoints({ pointCount })!.length).toBe(pointCount);
    },
  );

  it.prop([arbCount, arbRatio])(
    'star (with ratio) has exactly 2×pointCount vertices',
    (pointCount, innerRatio) => {
      expect(radialShapePoints({ pointCount, innerRatio })!.length).toBe(
        2 * pointCount,
      );
    },
  );
});

// -- I-R6 / I-R7 : validation of count and ratio ranges ---------------------

describe('radialShapePoints range validation', () => {
  it.prop([
    fc
      .integer({ min: -20, max: 200 })
      .filter((n) => n < RADIAL_MIN_POINT_COUNT || n > RADIAL_MAX_POINT_COUNT),
  ])('I-R6: point count outside [3, 60] ⇒ null', (pointCount) => {
    expect(radialShapePoints({ pointCount })).toBeNull();
  });

  it.prop([
    fc
      .double({ min: -1e6, max: 1e6, noNaN: true })
      .filter((n) => !Number.isInteger(n)),
  ])('I-R6: non-integer point count ⇒ null', (pointCount) => {
    expect(radialShapePoints({ pointCount })).toBeNull();
  });

  it.prop([
    arbCount,
    fc
      .double({ min: -100, max: 100, noNaN: true })
      .filter((r) => r < 0 || r > 1),
  ])('I-R7: inner ratio outside [0, 1] ⇒ null', (pointCount, innerRatio) => {
    expect(radialShapePoints({ pointCount, innerRatio })).toBeNull();
  });

  it.prop([arbCount])(
    'I-R7: inner ratio of exactly 0 is a valid star',
    (pointCount) => {
      const pts = radialShapePoints({ pointCount, innerRatio: 0 });
      expect(pts).not.toBeNull();
      expect(pts!.length).toBe(2 * pointCount);
      expect(allFinite(pts!)).toBe(true);
    },
  );
});

// -- I-R8 / I-R9 : corner radius clamping + smoothing on the built contour ---

const arbWH = fc.double({
  min: 1,
  max: 4000,
  noNaN: true,
  noDefaultInfinity: true,
});
const arbSignedDimension = fc.oneof(
  fc.constant(0),
  fc.double({ min: -4000, max: 4000, noNaN: true, noDefaultInfinity: true }),
);

describe('buildRadialContour corner radius + smoothing invariants', () => {
  it.prop([
    arbCount,
    fc.option(arbRatio, { nil: undefined }),
    arbWH,
    arbWH,
    fc.double({ min: 0, max: 1e7, noNaN: true, noDefaultInfinity: true }),
  ])(
    'I-R8: corner radius is clamped by adjacent edges — no proper self-intersection at any radius',
    (pointCount, innerRatio, width, height, cornerRadius) => {
      const sub = buildRadialContour({
        pointCount,
        innerRatio,
        width,
        height,
        cornerRadius,
      })!;
      expect(sub.closed).toBe(true);
      expect(handlesFinite(sub.vertices)).toBe(true);
      expect(hasProperSelfIntersection(verticesToPoints(sub.vertices))).toBe(
        false,
      );
    },
  );

  it.prop([
    arbCount,
    fc.option(arbRatio, { nil: undefined }),
    arbWH,
    arbWH,
    fc.double({ min: 0, max: 5000, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
  ])(
    'I-R9: smoothing in [0, 1] keeps every anchor + handle finite',
    (pointCount, innerRatio, width, height, cornerRadius, cornerSmoothing) => {
      const sub = buildRadialContour({
        pointCount,
        innerRatio,
        width,
        height,
        cornerRadius,
        cornerSmoothing,
      })!;
      expect(handlesFinite(sub.vertices)).toBe(true);
    },
  );

  it.prop([arbCount, fc.option(arbRatio, { nil: undefined }), arbWH, arbWH])(
    'zero corner radius yields the scaled sharp contour (straight vertices)',
    (pointCount, innerRatio, width, height) => {
      const sub = buildRadialContour({
        pointCount,
        innerRatio,
        width,
        height,
        cornerRadius: 0,
      })!;
      const sharp = radialShapePoints({ pointCount, innerRatio })!;
      expect(sub.vertices.length).toBe(sharp.length);
      sub.vertices.forEach((v, i) => {
        expect(v.vertexType).toBe('straight');
        expect(v.handleIn).toBeNull();
        expect(v.handleOut).toBeNull();
        expect(v.x).toBeCloseTo(sharp[i]!.x * width, 6);
        expect(v.y).toBeCloseTo(sharp[i]!.y * height, 6);
      });
    },
  );

  it.prop([
    arbCount,
    fc.option(arbRatio, { nil: undefined }),
    arbSignedDimension,
    arbSignedDimension,
    fc.double({ min: 0, max: 5000, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
  ])(
    'I-R10: finite signed and zero boxes preserve in-box anchors and finite handles',
    (pointCount, innerRatio, width, height, cornerRadius, cornerSmoothing) => {
      const sub = buildRadialContour({
        pointCount,
        innerRatio,
        width,
        height,
        cornerRadius,
        cornerSmoothing,
      });
      expect(sub).not.toBeNull();
      expect(handlesFinite(sub!.vertices)).toBe(true);
      for (const vertex of sub!.vertices) {
        expect(vertex.x).toBeGreaterThanOrEqual(Math.min(0, width) - EPS);
        expect(vertex.x).toBeLessThanOrEqual(Math.max(0, width) + EPS);
        expect(vertex.y).toBeGreaterThanOrEqual(Math.min(0, height) - EPS);
        expect(vertex.y).toBeLessThanOrEqual(Math.max(0, height) + EPS);
      }
    },
  );

  it('I-R10: a smoothed corner leaves the straight edge along it, so its controls stay in the box', () => {
    // The retired approximation drew the arc and LENGTHENED its handles by
    // (1 + smoothing), which aimed them at the corner apex and pushed a control
    // past the box edge (this very case reached y = -0.739). The shared kernel
    // leaves each straight edge with zero curvature instead, so the first
    // control lies ON that edge and nothing escapes the box.
    const sub = buildRadialContour({
      pointCount: 4,
      width: 100,
      height: 100,
      cornerRadius: 10,
      cornerSmoothing: 1,
    });
    expect(sub).not.toBeNull();
    expect(handlesFinite(sub!.vertices)).toBe(true);
    for (const vertex of sub!.vertices) {
      for (const handle of [vertex.handleIn, vertex.handleOut]) {
        if (handle === null) continue;
        expect(vertex.x + handle.x).toBeGreaterThanOrEqual(-EPS);
        expect(vertex.x + handle.x).toBeLessThanOrEqual(100 + EPS);
        expect(vertex.y + handle.y).toBeGreaterThanOrEqual(-EPS);
        expect(vertex.y + handle.y).toBeLessThanOrEqual(100 + EPS);
      }
    }

    // The onset's control is collinear with the edge running to the top vertex.
    const onset = sub!.vertices[0]!;
    expect(onset.handleOut).not.toBeNull();
    const edgeX = 50 - onset.x;
    const edgeY = 0 - onset.y;
    expect(edgeX * onset.handleOut!.y - edgeY * onset.handleOut!.x).toBeCloseTo(
      0,
      9,
    );
  });

  it('I-R10: non-finite dimensions fail closed', () => {
    const invalidDimensions: ReadonlyArray<readonly [number, number]> = [
      [Number.NaN, 100],
      [Number.POSITIVE_INFINITY, 100],
      [Number.NEGATIVE_INFINITY, 100],
      [100, Number.NaN],
      [100, Number.POSITIVE_INFINITY],
      [100, Number.NEGATIVE_INFINITY],
    ];
    for (const [width, height] of invalidDimensions) {
      expect(buildRadialContour({ pointCount: 5, width, height })).toBeNull();
    }
  });
});
