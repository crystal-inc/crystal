/**
 * The ONE corner kernel — the single construction behind every rounded or
 * smoothed corner in the product.
 *
 * The oracles below are hand-derived from the corner's own geometry, never from
 * the implementation's expression chain:
 *
 *   - a circular corner of radius `r` at interior angle `α` is tangent to both
 *     edges at distance `r / tan(α/2)` from the vertex, and the cubic that
 *     approximates its `π − α` sweep carries handles of `r · (4/3) · tan(θ/4)`;
 *   - a smoothed corner replaces the ends of that arc with zero-curvature
 *     transitions, so the control point next to the straight edge lies ON that
 *     edge — the property the retired handle-lengthening approximation could
 *     never produce;
 *   - each corner may consume at most its proportional share of each adjacent
 *     edge, so two corners sharing an edge meet at most exactly.
 */
import { describe, expect, it } from 'vitest';
import {
  contourCornerRadii,
  roundedCornerVertices,
  roundContourCorners,
  shareOfEdge,
} from '../../src/geometry/cornerKernel';
import { buildRadialContour } from '../../src/geometry/radialShape';
import { rectToSubPath } from '../../src/paths/conversion';
import { uniformCorners } from '@repo/shared';
import type { Point } from '../../src/geometry/types';
import type { PathVertex } from '../../src/nodes/types';

const P = (x: number, y: number): Point => ({ x, y });

function expectPointClose(
  actual: { x: number; y: number } | null,
  expected: { x: number; y: number } | null,
  label: string,
): void {
  if (expected === null) {
    expect(actual, label).toBeNull();
    return;
  }
  expect(actual, label).not.toBeNull();
  expect(actual!.x, `${label}.x`).toBeCloseTo(expected.x, 6);
  expect(actual!.y, `${label}.y`).toBeCloseTo(expected.y, 6);
}

function expectVertexClose(
  actual: PathVertex,
  expected: {
    x: number;
    y: number;
    handleIn: Point | null;
    handleOut: Point | null;
  },
  label: string,
): void {
  expect(actual.x, `${label}.x`).toBeCloseTo(expected.x, 6);
  expect(actual.y, `${label}.y`).toBeCloseTo(expected.y, 6);
  expectPointClose(actual.handleIn, expected.handleIn, `${label}.handleIn`);
  expectPointClose(actual.handleOut, expected.handleOut, `${label}.handleOut`);
}

/** `p` expressed in the corner's own `(eIn, eOut)` basis. */
function inCornerBasis(
  offset: Point,
  eIn: Point,
  eOut: Point,
): { along: number; across: number } {
  // Solve offset = along·eIn + across·eOut for the (independent) edge pair.
  const determinant = eIn.x * eOut.y - eIn.y * eOut.x;
  return {
    along: (offset.x * eOut.y - offset.y * eOut.x) / determinant,
    across: (eIn.x * offset.y - eIn.y * offset.x) / determinant,
  };
}

function unit(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  return { x: dx / length, y: dy / length };
}

/** Every anchor and handle of one corner, in that corner's own basis. */
function cornerShape(
  vertices: readonly PathVertex[],
  corner: Point,
  previous: Point,
  next: Point,
): Array<Record<string, number>> {
  const eIn = unit(corner, previous);
  const eOut = unit(corner, next);
  return vertices.map((vertex) => {
    const anchor = inCornerBasis(
      P(vertex.x - corner.x, vertex.y - corner.y),
      eIn,
      eOut,
    );
    const handleIn = vertex.handleIn
      ? inCornerBasis(vertex.handleIn, eIn, eOut)
      : null;
    const handleOut = vertex.handleOut
      ? inCornerBasis(vertex.handleOut, eIn, eOut)
      : null;
    return {
      anchorAlong: anchor.along,
      anchorAcross: anchor.across,
      handleInAlong: handleIn ? handleIn.along : Number.NaN,
      handleInAcross: handleIn ? handleIn.across : Number.NaN,
      handleOutAlong: handleOut ? handleOut.along : Number.NaN,
      handleOutAcross: handleOut ? handleOut.across : Number.NaN,
    };
  });
}

const SQRT_HALF = Math.SQRT1_2; // 0.7071067811865476

// ── the construction itself ────────────────────────────────────────────────

describe('roundedCornerVertices — the circular corner (no smoothing)', () => {
  it('is tangent to both edges at r/tan(α/2) and carries the arc cubic, at a right angle', () => {
    const vertices = roundedCornerVertices({
      previous: P(0, -100),
      corner: P(0, 0),
      next: P(100, 0),
      radius: 10,
      smoothing: 0,
      budget: 50,
    });

    // r / tan(45°) = 10 back along each edge; handle = 10 · (4/3) · tan(22.5°).
    const handle = 5.522847498307933;
    expect(vertices).not.toBeNull();
    expect(vertices!).toHaveLength(2);
    expectVertexClose(
      vertices![0]!,
      { x: 0, y: -10, handleIn: null, handleOut: P(0, handle) },
      'entering anchor',
    );
    expectVertexClose(
      vertices![1]!,
      { x: 10, y: 0, handleIn: P(-handle, 0), handleOut: null },
      'leaving anchor',
    );
    expect(vertices!.every((v) => v.vertexType === 'asymmetric')).toBe(true);
  });

  it('works at an interior angle that is not a right angle (60°)', () => {
    // Edges leaving the vertex at 120° and 60°: a 60° interior angle.
    const eIn = P(-0.5, Math.sqrt(3) / 2);
    const eOut = P(0.5, Math.sqrt(3) / 2);
    const vertices = roundedCornerVertices({
      previous: P(eIn.x * 200, eIn.y * 200),
      corner: P(0, 0),
      next: P(eOut.x * 200, eOut.y * 200),
      radius: 12,
      smoothing: 0,
      budget: 1000,
    });

    // setback = 12 / tan(30°) = 12√3 = 20.7846…; handle = 12 · (4/3) · tan(30°).
    const setback = 12 * Math.sqrt(3);
    const handle = 12 * (4 / 3) * Math.tan(Math.PI / 6);
    expect(vertices).not.toBeNull();
    expect(vertices!).toHaveLength(2);
    expectVertexClose(
      vertices![0]!,
      {
        x: eIn.x * setback,
        y: eIn.y * setback,
        handleIn: null,
        handleOut: P(-eIn.x * handle, -eIn.y * handle),
      },
      '60° entering anchor',
    );
    expectVertexClose(
      vertices![1]!,
      {
        x: eOut.x * setback,
        y: eOut.y * setback,
        handleIn: P(-eOut.x * handle, -eOut.y * handle),
        handleOut: null,
      },
      '60° leaving anchor',
    );
    // Independent check: the anchors sit 18 above the vertex and ±10.392 across.
    expect(vertices![0]!.y).toBeCloseTo(18, 6);
    expect(vertices![0]!.x).toBeCloseTo(-10.392304845413264, 6);
  });

  it('places both anchors exactly r/tan(α/2) from the vertex at any interior angle', () => {
    for (const interiorDegrees of [15, 37, 60, 90, 121, 155, 179]) {
      const half = ((interiorDegrees / 2) * Math.PI) / 180;
      const eIn = P(-Math.sin(half), Math.cos(half));
      const eOut = P(Math.sin(half), Math.cos(half));
      const radius = 7;
      const vertices = roundedCornerVertices({
        previous: P(eIn.x * 1e4, eIn.y * 1e4),
        corner: P(0, 0),
        next: P(eOut.x * 1e4, eOut.y * 1e4),
        radius,
        smoothing: 0,
        budget: 1e4,
      })!;
      const expectedSetback = radius / Math.tan(half);
      for (const vertex of vertices) {
        expect(
          Math.hypot(vertex.x, vertex.y),
          `${interiorDegrees}° setback`,
        ).toBeCloseTo(expectedSetback, 6);
      }
    }
  });
});

describe('roundedCornerVertices — smoothing', () => {
  it('at full smoothing puts the control next to the straight edge ON that edge', () => {
    // A zero-curvature junction: the first control point is collinear with the
    // anchor along the incoming edge. The retired approximation instead aimed
    // every handle at the corner apex, so this assertion inverts cleanly.
    const vertices = roundedCornerVertices({
      previous: P(0, -100),
      corner: P(0, 0),
      next: P(100, 0),
      radius: 10,
      smoothing: 1,
      budget: 50,
    })!;

    // p = (1 + 1) · setback = 20; apex offset = 10·(1 − cos 135°) = 2.9289…
    const apex = 10 * (1 - SQRT_HALF);
    const transition = (2 * (20 - 2 * apex)) / 3; // a = 2b, a + b = p − A − c
    expect(vertices).toHaveLength(3);
    expectVertexClose(
      vertices[0]!,
      { x: 0, y: -20, handleIn: null, handleOut: P(0, transition) },
      'onset',
    );
    expectVertexClose(
      vertices[1]!,
      {
        x: apex,
        y: -apex,
        handleIn: P(-apex, -apex),
        handleOut: P(apex, apex),
      },
      'apex',
    );
    expectVertexClose(
      vertices[2]!,
      { x: 20, y: 0, handleIn: P(-transition, 0), handleOut: null },
      'outset',
    );

    // The onset's control lies ON the incoming edge (x === 0 there).
    expect(vertices[0]!.x + vertices[0]!.handleOut!.x).toBeCloseTo(0, 9);
    // …and the outset's control lies ON the outgoing edge (y === 0 there).
    expect(vertices[2]!.y + vertices[2]!.handleIn!.y).toBeCloseTo(0, 9);
  });

  it('emits a zero-curvature onset, an arc and a mirrored outset at partial smoothing', () => {
    const vertices = roundedCornerVertices({
      previous: P(0, -100),
      corner: P(0, 0),
      next: P(100, 0),
      radius: 10,
      smoothing: 0.5,
      budget: 50,
    })!;

    expect(vertices).toHaveLength(4);
    // The corner consumes (1 + 0.5)·10 = 15 of each edge.
    expect(vertices[0]!.x).toBeCloseTo(0, 9);
    expect(vertices[0]!.y).toBeCloseTo(-15, 9);
    expect(vertices[3]!.x).toBeCloseTo(15, 9);
    expect(vertices[3]!.y).toBeCloseTo(0, 9);
    // Zero curvature at both flat-edge junctions.
    expect(vertices[0]!.x + vertices[0]!.handleOut!.x).toBeCloseTo(0, 9);
    expect(vertices[3]!.y + vertices[3]!.handleIn!.y).toBeCloseTo(0, 9);
    // The two interior anchors keep their handles collinear (G1 across the arc).
    for (const vertex of [vertices[1]!, vertices[2]!]) {
      const cross =
        vertex.handleIn!.x * vertex.handleOut!.y -
        vertex.handleIn!.y * vertex.handleOut!.x;
      expect(cross).toBeCloseTo(0, 6);
    }
    // The construction stays symmetric about the corner bisector.
    expect(vertices[1]!.x).toBeCloseTo(-vertices[2]!.y, 6);
    expect(vertices[1]!.y).toBeCloseTo(-vertices[2]!.x, 6);
  });

  it('lays the same construction into any interior angle, not just a right one', () => {
    // The defining properties of a smoothed corner, restated from its geometry
    // rather than from the implementation's arithmetic. A right-angle-only
    // construction — an arc measure of 90°·(1 − cs) and a √2 that is really
    // 2·sin(α/2) — satisfies all of them at 90° and none of them elsewhere.
    for (const interiorDegrees of [23, 47, 60, 90, 118, 151]) {
      for (const smoothing of [0.2, 0.5, 0.85]) {
        const label = `${interiorDegrees}° @ ${smoothing}`;
        const alpha = (interiorDegrees * Math.PI) / 180;
        const half = alpha / 2;
        const eIn = P(-Math.sin(half), Math.cos(half));
        const eOut = P(Math.sin(half), Math.cos(half));
        const radius = 9;
        const vertices = roundedCornerVertices({
          previous: P(eIn.x * 1e5, eIn.y * 1e5),
          corner: P(0, 0),
          next: P(eOut.x * 1e5, eOut.y * 1e5),
          radius,
          smoothing,
          budget: 1e5,
        })!;
        expect(vertices, label).toHaveLength(4);
        const [onset, arcStart, arcEnd, outset] = vertices as [
          PathVertex,
          PathVertex,
          PathVertex,
          PathVertex,
        ];

        // The corner reaches (1 + smoothing) setbacks along each edge.
        const reach = (1 + smoothing) * (radius / Math.tan(half));
        expect(
          Math.hypot(onset.x, onset.y),
          `${label} onset reach`,
        ).toBeCloseTo(reach, 6);
        expect(
          Math.hypot(outset.x, outset.y),
          `${label} outset reach`,
        ).toBeCloseTo(reach, 6);

        // Zero curvature: the control next to each straight edge is ON it.
        const onsetControl = P(
          onset.x + onset.handleOut!.x,
          onset.y + onset.handleOut!.y,
        );
        expect(
          onsetControl.x * eIn.y - onsetControl.y * eIn.x,
          `${label} onset control off its edge`,
        ).toBeCloseTo(0, 6);
        const outsetControl = P(
          outset.x + outset.handleIn!.x,
          outset.y + outset.handleIn!.y,
        );
        expect(
          outsetControl.x * eOut.y - outsetControl.y * eOut.x,
          `${label} outset control off its edge`,
        ).toBeCloseTo(0, 6);

        // The arc's ends lie on the circle of radius r inscribed tangent to
        // both edges — centred on the bisector at r / sin(α/2).
        const centre = P(0, radius / Math.sin(half));
        const spoke = (v: PathVertex): Point => ({
          x: v.x - centre.x,
          y: v.y - centre.y,
        });
        const startSpoke = spoke(arcStart);
        const endSpoke = spoke(arcEnd);
        expect(
          Math.hypot(startSpoke.x, startSpoke.y),
          `${label} arc start radius`,
        ).toBeCloseTo(radius, 6);
        expect(
          Math.hypot(endSpoke.x, endSpoke.y),
          `${label} arc end radius`,
        ).toBeCloseTo(radius, 6);

        // Its handles are tangent to that circle (perpendicular to the spoke).
        expect(
          startSpoke.x * arcStart.handleOut!.x +
            startSpoke.y * arcStart.handleOut!.y,
          `${label} arc start tangent`,
        ).toBeCloseTo(0, 6);
        expect(
          endSpoke.x * arcEnd.handleIn!.x + endSpoke.y * arcEnd.handleIn!.y,
          `${label} arc end tangent`,
        ).toBeCloseTo(0, 6);

        // What is left of the turn is exactly θ·(1 − smoothing) — the corner's
        // OWN turn, which is the whole point of the generalization.
        const sweep = Math.acos(
          Math.max(
            -1,
            Math.min(
              1,
              (startSpoke.x * endSpoke.x + startSpoke.y * endSpoke.y) /
                (radius * radius),
            ),
          ),
        );
        expect(sweep, `${label} arc sweep`).toBeCloseTo(
          (Math.PI - alpha) * (1 - smoothing),
          6,
        );

        // And the whole corner is symmetric about the bisector (the +y axis).
        expect(onset.x, `${label} symmetry`).toBeCloseTo(-outset.x, 6);
        expect(onset.y, `${label} symmetry`).toBeCloseTo(outset.y, 6);
        expect(arcStart.x, `${label} arc symmetry`).toBeCloseTo(-arcEnd.x, 6);
        expect(arcStart.y, `${label} arc symmetry`).toBeCloseTo(arcEnd.y, 6);
      }
    }
  });

  it('zero smoothing is the plain arc, and is the boundary approached from above', () => {
    const arc = roundedCornerVertices({
      previous: P(0, -100),
      corner: P(0, 0),
      next: P(100, 0),
      radius: 10,
      smoothing: 0,
      budget: 50,
    })!;
    const nearlyArc = roundedCornerVertices({
      previous: P(0, -100),
      corner: P(0, 0),
      next: P(100, 0),
      radius: 10,
      smoothing: 1e-7,
      budget: 50,
    })!;

    expect(arc).toHaveLength(2);
    expect(nearlyArc).toHaveLength(4);
    // The onset has all but collapsed back onto the arc's own anchor.
    expect(nearlyArc[0]!.y).toBeCloseTo(arc[0]!.y, 5);
    expect(nearlyArc[3]!.x).toBeCloseTo(arc[1]!.x, 5);
  });
});

describe('roundedCornerVertices — degenerate corners stay sharp', () => {
  it('refuses a zero-length incoming edge', () => {
    expect(
      roundedCornerVertices({
        previous: P(0, 0),
        corner: P(0, 0),
        next: P(100, 0),
        radius: 10,
        smoothing: 0.5,
        budget: 50,
      }),
    ).toBeNull();
  });

  it('refuses a zero-length outgoing edge', () => {
    expect(
      roundedCornerVertices({
        previous: P(-100, 0),
        corner: P(0, 0),
        next: P(0, 0),
        radius: 10,
        smoothing: 0.5,
        budget: 50,
      }),
    ).toBeNull();
  });

  it('refuses collinear neighbours (nothing to round)', () => {
    expect(
      roundedCornerVertices({
        previous: P(-100, 0),
        corner: P(0, 0),
        next: P(100, 0),
        radius: 10,
        smoothing: 0.5,
        budget: 50,
      }),
    ).toBeNull();
  });

  it('refuses a collapsed spike (both edges leave along one ray)', () => {
    expect(
      roundedCornerVertices({
        previous: P(100, 0),
        corner: P(0, 0),
        next: P(50, 0),
        radius: 10,
        smoothing: 0.5,
        budget: 50,
      }),
    ).toBeNull();
  });

  it('refuses a zero radius and a zero budget', () => {
    const base = {
      previous: P(0, -100),
      corner: P(0, 0),
      next: P(100, 0),
      smoothing: 0.5,
    };
    expect(
      roundedCornerVertices({ ...base, radius: 0, budget: 50 }),
    ).toBeNull();
    expect(
      roundedCornerVertices({ ...base, radius: 10, budget: 0 }),
    ).toBeNull();
  });

  it('normalizes a non-finite or negative radius, smoothing and budget', () => {
    const base = {
      previous: P(0, -100),
      corner: P(0, 0),
      next: P(100, 0),
      budget: 50,
    };
    // The canonical domain already in force for radial shapes: an unusable
    // radius is zero, which is a sharp corner, not an unbounded one.
    for (const radius of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
    ]) {
      expect(
        roundedCornerVertices({ ...base, radius, smoothing: 0 }),
        `radius ${radius}`,
      ).toBeNull();
    }
    const reference = roundedCornerVertices({
      ...base,
      radius: 10,
      smoothing: 0,
    })!;
    for (const smoothing of [Number.NaN, -1]) {
      expect(roundedCornerVertices({ ...base, radius: 10, smoothing })).toEqual(
        reference,
      );
    }
    expect(
      roundedCornerVertices({ ...base, radius: 10, smoothing: 5 }),
    ).toEqual(roundedCornerVertices({ ...base, radius: 10, smoothing: 1 }));
  });
});

// ── the budget: each corner's share of the edges it sits between ───────────

describe('roundContourCorners — a corner never outgrows its share of an edge', () => {
  const stadium: Point[] = [P(0, 0), P(100, 0), P(100, 40), P(0, 40)];

  it('reduces a radius past its budget to fit, producing a capsule', () => {
    const vertices = roundContourCorners(stadium, [1000, 1000, 1000, 1000], 0);

    // Short edge is 40, split evenly ⇒ 20 per corner; the long edge would allow
    // 50, so 20 wins and every corner draws a 20-radius quarter turn.
    expect(vertices).toHaveLength(8);
    const anchors = vertices.map((v) => [v.x, v.y]);
    expect(anchors).toEqual([
      [0, 20],
      [20, 0],
      [80, 0],
      [100, 20],
      [100, 20],
      [80, 40],
      [20, 40],
      [0, 20],
    ]);
  });

  it('lands on the same contour for a radius exactly at the budget, and below it does not', () => {
    const clamped = roundContourCorners(stadium, [1000, 1000, 1000, 1000], 0);
    const exact = roundContourCorners(stadium, [20, 20, 20, 20], 0);
    const under = roundContourCorners(stadium, [19, 19, 19, 19], 0);

    expect(exact).toEqual(clamped);
    expect(under).not.toEqual(clamped);
    expect(under[0]!.y).toBeCloseTo(19, 9);
  });

  it('gives each corner its proportional share when the two radii differ', () => {
    // A 100 x 200 ring, so the 100-long top edge is what binds. Its two corners
    // ask for 30 and 90, so the edge is split 25 / 75 — and because both are
    // over their share, the two corners meet exactly, with nothing left over.
    const tall: Point[] = [P(0, 0), P(100, 0), P(100, 200), P(0, 200)];
    const vertices = roundContourCorners(tall, [30, 90, 90, 30], 0);
    const topLeftLeaving = vertices[1]!;
    const topRightEntering = vertices[2]!;

    expect(topLeftLeaving.y).toBeCloseTo(0, 9);
    expect(topRightEntering.y).toBeCloseTo(0, 9);
    expect(topLeftLeaving.x).toBeCloseTo(25, 9);
    expect(topRightEntering.x).toBeCloseTo(25, 9);
  });

  it('never lets two corners on one edge overlap, for any requested radii', () => {
    const ring: Point[] = [P(0, 0), P(120, 0), P(120, 55), P(0, 55)];
    for (const radii of [
      [5, 5, 5, 5],
      [0, 400, 0, 400],
      [1e6, 1, 1e6, 1],
      [37, 12, 0, 900],
    ]) {
      const vertices = roundContourCorners(ring, radii, 0.7);
      for (const vertex of vertices) {
        expect(Number.isFinite(vertex.x)).toBe(true);
        expect(Number.isFinite(vertex.y)).toBe(true);
        expect(vertex.x).toBeGreaterThanOrEqual(-1e-9);
        expect(vertex.x).toBeLessThanOrEqual(120 + 1e-9);
        expect(vertex.y).toBeGreaterThanOrEqual(-1e-9);
        expect(vertex.y).toBeLessThanOrEqual(55 + 1e-9);
      }
    }
  });

  it('publishes how ONE edge is shared, so a second reader need not restate it', () => {
    // The whole rule, in isolation: the two corners of an edge split it in
    // proportion to what they ask for, and halve it when neither asks.
    expect(shareOfEdge(100, 30, 90)).toBe(25);
    expect(shareOfEdge(100, 0, 0)).toBe(50);
    expect(shareOfEdge(100, 7, 7)).toBe(50);

    // A corner whose neighbour asks nothing may take the whole edge — the
    // reading that a half-of-the-span clamp cannot produce.
    expect(shareOfEdge(100, 5, 0)).toBe(100);
    expect(shareOfEdge(100, 0, 5)).toBe(0);

    // The far end's portion is the REMAINDER, so the two are complementary
    // however the division rounds and the corners can never overlap.
    for (const [near, far] of [
      [30, 70],
      [1, 3],
      [1e-9, 1],
      [1e6, 7],
    ] as const) {
      expect(
        shareOfEdge(100, near, far) + (100 - shareOfEdge(100, near, far)),
      ).toBe(100);
    }

    // It is the same rule the whole-ring allocator applies: a lone 100 on a
    // 100-long edge is the ring's answer too.
    expect(shareOfEdge(100, 100, 0)).toBe(
      contourCornerRadii(
        [P(0, 0), P(100, 0), P(100, 300), P(0, 300)],
        [100, 0, 0, 0],
      )[0],
    );
  });

  it('publishes the radius each corner actually gets, so a caller need not restate the rule', () => {
    // A consumer that needs the effective RADIUS rather than the contour — the
    // renderer, which paints an unsmoothed box as an RRect carrying per-corner
    // radii — asks the kernel for it. Stadium, every corner over budget: the
    // 40-tall edge splits evenly, so 20 per corner even though the 100-long
    // edge would allow 50.
    expect(contourCornerRadii(stadium, [1000, 1000, 1000, 1000])).toEqual([
      20, 20, 20, 20,
    ]);

    // Both top corners over their share of a 100-long edge that binds before
    // the 200-tall ones do: 30 and 90 split it 25 / 75.
    const tall: Point[] = [P(0, 0), P(100, 0), P(100, 200), P(0, 200)];
    expect(contourCornerRadii(tall, [30, 90, 90, 30])).toEqual([
      25, 75, 75, 25,
    ]);

    // A zero-radius corner claims nothing, so its neighbour may take the WHOLE
    // edge they share — bounded only by the other edge each one sits on.
    expect(contourCornerRadii(stadium, [0, 1000, 1000, 0])).toEqual([
      0, 20, 20, 0,
    ]);

    // A radius that fits comes back untouched.
    expect(contourCornerRadii(stadium, [5, 7, 0, 3])).toEqual([5, 7, 0, 3]);

    // Off a right angle the answer is a RADIUS, not a setback: an equilateral
    // triangle's 60° corner reaching 20 along each edge is a radius of
    // 20 · tan(30°) = 11.547, not 20.
    const triangle: Point[] = [P(0, 0), P(40, 0), P(20, 20 * Math.sqrt(3))];
    expect(contourCornerRadii(triangle, [1e6, 1e6, 1e6])[0]).toBeCloseTo(
      20 * Math.tan(Math.PI / 6),
      9,
    );

    // And what it publishes is what the rounding uses: every corner's anchors
    // sit exactly that radius back from the vertex, at a right angle.
    const effective = contourCornerRadii(stadium, [1000, 1000, 1000, 1000]);
    const vertices = roundContourCorners(stadium, [1000, 1000, 1000, 1000], 0);
    expect(vertices[0]!.y).toBeCloseTo(effective[0]!, 9);
    expect(vertices[1]!.x).toBeCloseTo(effective[0]!, 9);
  });

  it('keeps a zero-radius corner sharp and hands the whole edge to its neighbour', () => {
    const vertices = roundContourCorners(stadium, [0, 1000, 1000, 0], 0);

    // Two sharp corners, and two that each own a whole 100-long edge but are
    // still bounded by the 40-tall edge they share with each other.
    expect(vertices).toHaveLength(6);
    expect(vertices[0]).toEqual({
      x: 0,
      y: 0,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight',
    });
    expect(vertices[5]).toEqual({
      x: 0,
      y: 40,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight',
    });
    expect(vertices.slice(1, 5).map((v) => [v.x, v.y])).toEqual([
      [80, 0],
      [100, 20],
      [100, 20],
      [80, 40],
    ]);
  });
});

// ── one construction, two shape families ───────────────────────────────────

describe('a rectangle and a polygon share one corner construction', () => {
  it('produces the same corner in the corner’s own frame, at the same smoothing', () => {
    const radius = 15;
    const smoothing = 0.6;

    // The rectangle places its vertices at the box corners…
    const rect = rectToSubPath(
      { x: 0, y: 0, width: 200, height: 200 },
      { cornerRadii: uniformCorners(radius), cornerSmoothing: smoothing },
    );
    // …and the polygon places them on an ellipse. Both corners are right
    // angles, but the polygon's are turned 45° relative to the rectangle's.
    const diamond = buildRadialContour({
      pointCount: 4,
      width: 200,
      height: 200,
      cornerRadius: radius,
      cornerSmoothing: smoothing,
    })!;

    const perCorner = rect.vertices.length / 4;
    expect(perCorner).toBe(diamond.vertices.length / 4);

    const rectCorner = cornerShape(
      rect.vertices.slice(0, perCorner),
      P(0, 0),
      P(0, 200),
      P(200, 0),
    );
    const diamondCorner = cornerShape(
      diamond.vertices.slice(0, perCorner),
      P(100, 0),
      P(0, 100),
      P(200, 100),
    );

    expect(rectCorner).toHaveLength(4);
    rectCorner.forEach((expected, index) => {
      const actual = diamondCorner[index]!;
      for (const key of Object.keys(expected)) {
        const want = expected[key]!;
        const got = actual[key]!;
        if (Number.isNaN(want)) {
          expect(got, `${key}[${index}]`).toBeNaN();
        } else {
          expect(got, `${key}[${index}]`).toBeCloseTo(want, 6);
        }
      }
    });
  });
});
