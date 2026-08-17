/**
 * Support code for the `borderRegion` property tests — arbitraries plus a
 * bezier-flattening self-intersection probe.
 *
 * The probe intentionally does NOT reuse the radial suite's anchor-only
 * `hasProperSelfIntersection`: a rounded border's corners are cubic arcs, and an
 * anchor-only polyline is blind to an arc that bulges across another edge (the
 * Task-4.6 review's I-R8 note). Each cubic segment is flattened to a dense
 * polyline first, then the crossing test runs over that.
 */
import { fc } from '@fast-check/vitest';
import type { CornerValues, SideValues } from '@repo/shared';
import type { Point } from '../../../src/geometry/types';
import type { PathVertex, SubPath } from '../../../src/nodes/types';

// -- arbitraries -------------------------------------------------------------

export type BorderPosition = 'inside' | 'center' | 'outside';

export interface BorderCase {
  width: number;
  height: number;
  widths: SideValues<number>;
  /**
   * Each corner's radius as a fraction of `min(width,height)/2`. It reaches
   * WELL past 1 on purpose: an edge is shared between its two corners in
   * proportion to what they ask, so a corner whose neighbour asks little may
   * legitimately reach far past half the span, and a fraction capped at 1 could
   * never present the contour with a division to make (CRY-127).
   */
  radiusFractions: CornerValues<number>;
  position: BorderPosition;
}

const arbDim = fc.double({ min: 1, max: 4000, noNaN: true, noDefaultInfinity: true });
const arbWidth = fc.double({ min: 0, max: 200, noNaN: true, noDefaultInfinity: true });
const arbFraction = fc.double({ min: 0, max: 4, noNaN: true, noDefaultInfinity: true });
const arbPosition = fc.constantFrom<BorderPosition>('inside', 'center', 'outside');

/** A stroke width per edge, top/right/bottom/left ∈ [0,200]. */
export const arbSideWidths = fc.record<SideValues<number>>({
  top: arbWidth,
  right: arbWidth,
  bottom: arbWidth,
  left: arbWidth,
});

export const arbStrokeWidth = arbWidth;

export const arbBorderCase = fc.record<BorderCase>({
  width: arbDim,
  height: arbDim,
  widths: arbSideWidths,
  radiusFractions: fc.record({
    topLeft: arbFraction,
    topRight: arbFraction,
    bottomRight: arbFraction,
    bottomLeft: arbFraction,
  }),
  position: arbPosition,
});

/** Resolve a case's radius fractions to absolute scalar per-corner radii. */
export function radiiFromCase(c: BorderCase): CornerValues<number> {
  const maxR = Math.min(c.width, c.height) / 2;
  return {
    topLeft: c.radiusFractions.topLeft * maxR,
    topRight: c.radiusFractions.topRight * maxR,
    bottomRight: c.radiusFractions.bottomRight * maxR,
    bottomLeft: c.radiusFractions.bottomLeft * maxR,
  };
}

export function allWidthsZero(w: SideValues<number>): boolean {
  return w.top === 0 && w.right === 0 && w.bottom === 0 && w.left === 0;
}

/**
 * Read the per-corner `(rx, ry)` reaches back off a contour whose working rect
 * is `[L..R]×[T..B]`. A corner that collapsed to a single sharp vertex reads as
 * `(0, 0)`; a rounded one emits its two edge-tangent vertices, so the reaches
 * fall out of their offsets from the corner.
 *
 * Reading them back is DELIBERATELY not the same act as rebuilding the contour
 * and comparing: a contour compared against another call of the same builder
 * agrees with itself no matter what that builder does. These come off the
 * vertices, so they say where the corner actually landed.
 */
export function cornerReaches(
  sub: SubPath,
  L: number,
  T: number,
  R: number,
  B: number,
): CornerValues<{ rx: number; ry: number }> {
  const v = sub.vertices;
  let i = 0;
  const read = (
    from: (first: PathVertex, second: PathVertex) => { rx: number; ry: number },
  ): { rx: number; ry: number } => {
    const first = v[i]!;
    if (first.vertexType === 'straight') {
      i += 1;
      return { rx: 0, ry: 0 };
    }
    const second = v[i + 1]!;
    i += 2;
    return from(first, second);
  };

  // Clockwise from the top-left, matching the contour's own emission order.
  const topLeft = read((first, second) => ({ rx: second.x - L, ry: first.y - T }));
  const topRight = read((first, second) => ({ rx: R - first.x, ry: second.y - T }));
  const bottomRight = read((first, second) => ({ rx: R - second.x, ry: B - first.y }));
  const bottomLeft = read((first, second) => ({ rx: first.x - L, ry: B - second.y }));
  return { topLeft, topRight, bottomRight, bottomLeft };
}

/**
 * Two lengths that are the same length, allowing for the last few ulps.
 *
 * The tolerance is RELATIVE because a reach is recovered by subtracting two
 * coordinates: a radius of `1e-9` on a box 4000 across simply cannot come back
 * bit-exact, and that arithmetic is the probe's, not the contour's. It stays
 * tight enough that any real disagreement — a corner cut to half its edge, or
 * grown by a stroke it should not have been — is orders of magnitude outside.
 */
export function sameLength(actual: number, expected: number): boolean {
  return (
    Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(actual), Math.abs(expected))
  );
}

// -- bezier flattening -------------------------------------------------------

const FLATTEN_STEPS = 16;

function cubicAt(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

/**
 * Flatten a closed contour to a dense polyline. Handles are RELATIVE offsets
 * (control point = anchor + handle), matching `roundedRectContour` /
 * `paths/conversion.ts`. A segment with both handles null is a straight edge
 * (the cubic collapses to linear interpolation, so it flattens the same way).
 * Each segment contributes `FLATTEN_STEPS` points on `[0,1)`; the next segment's
 * start point is the shared anchor, so there are no duplicate anchors.
 */
export function flattenContour(sub: SubPath): Point[] {
  const v = sub.vertices;
  const n = v.length;
  const pts: Point[] = [];
  for (let i = 0; i < n; i++) {
    const a = v[i]!;
    const b = v[(i + 1) % n]!;
    const p0: Point = { x: a.x, y: a.y };
    const p3: Point = { x: b.x, y: b.y };
    const p1: Point = a.handleOut ? { x: a.x + a.handleOut.x, y: a.y + a.handleOut.y } : p0;
    const p2: Point = b.handleIn ? { x: b.x + b.handleIn.x, y: b.y + b.handleIn.y } : p3;
    for (let k = 0; k < FLATTEN_STEPS; k++) {
      pts.push(cubicAt(p0, p1, p2, p3, k / FLATTEN_STEPS));
    }
  }
  return pts;
}

// -- geometry probes ---------------------------------------------------------

const EPS = 1e-6;

function orient(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/**
 * Proper segment intersection: the two open segments cross transversally.
 * Shared endpoints and collinear touching do NOT count — so a densely flattened
 * SIMPLE curve (whose neighbouring samples merely touch at shared points) is not
 * flagged, only a genuine self-crossing is.
 */
function properlyIntersect(p1: Point, p2: Point, p3: Point, p4: Point): boolean {
  const d1 = orient(p3, p4, p1);
  const d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3);
  const d4 = orient(p1, p2, p4);
  return (
    ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) &&
    ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
  );
}

/** True when the closed polyline `pts` has any proper self-crossing. */
export function hasProperSelfIntersection(pts: readonly Point[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a1 = pts[i]!;
    const a2 = pts[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      // Skip adjacent edges (shared endpoint) and the closing wrap pair.
      if (j === (i + 1) % n || (j + 1) % n === i) continue;
      const b1 = pts[j]!;
      const b2 = pts[(j + 1) % n]!;
      if (properlyIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

export function pointsFinite(pts: readonly Point[]): boolean {
  return pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

export function handlesFinite(vertices: readonly PathVertex[]): boolean {
  return vertices.every(
    (v) =>
      Number.isFinite(v.x) &&
      Number.isFinite(v.y) &&
      (v.handleIn === null || (Number.isFinite(v.handleIn.x) && Number.isFinite(v.handleIn.y))) &&
      (v.handleOut === null || (Number.isFinite(v.handleOut.x) && Number.isFinite(v.handleOut.y))),
  );
}
