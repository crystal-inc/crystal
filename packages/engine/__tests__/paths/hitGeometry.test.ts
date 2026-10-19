import { describe, it, expect } from 'vitest';
import {
  distanceToSubPaths,
  distanceToDrawnOutline,
} from '../../src/paths/hitGeometry';
import {
  rectToSubPath,
  ellipseToSubPath,
  lineToSubPath,
} from '../../src/paths/conversion';
import { buildRadialContour } from '../../src/geometry/radialShape';
import type { Point } from '../../src/geometry/types';
import type { SubPath } from '../../src/nodes/types';

/** A closed ring of straight vertices, in the order given. */
function ring(points: readonly (readonly [number, number])[]): SubPath {
  return {
    vertices: points.map(([x, y]) => ({
      x,
      y,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight' as const,
    })),
    closed: true,
  };
}

it('measures stroke distance inside a fill and omits an open contour closing edge', () => {
  const closed = ring([
    [0, 0],
    [100, 0],
    [100, 100],
  ]);
  expect(distanceToSubPaths([closed], { x: 50, y: 25 }, 'nonzero')).toBe(0);
  expect(distanceToDrawnOutline([closed], { x: 50, y: 25 })).toBeCloseTo(
    25 / Math.sqrt(2),
  );
  expect(
    distanceToDrawnOutline([{ ...closed, closed: false }], { x: 50, y: 50 }),
  ).toBe(50);
  expect(distanceToDrawnOutline([closed], { x: NaN, y: 0 })).toBe(Infinity);
});

/** The average of a contour's anchors — inside every shape used here. */
function centroid(subPath: SubPath): Point {
  const n = subPath.vertices.length;
  return {
    x: subPath.vertices.reduce((sum, v) => sum + v.x, 0) / n,
    y: subPath.vertices.reduce((sum, v) => sum + v.y, 0) / n,
  };
}

/** `factor` of the way from `from` towards `to`, and past it when `factor > 1`. */
function along(from: Point, to: Point, factor: number): Point {
  return {
    x: from.x + (to.x - from.x) * factor,
    y: from.y + (to.y - from.y) * factor,
  };
}

const BOX = rectToSubPath({ x: 0, y: 0, width: 100, height: 100 });

/**
 * The predicate the distance answers: is the point on the region, once
 * `tolerance` is forgiven? Spelt out here rather than exported, because the
 * production callers compare the distance against their own reach and it is
 * that comparison — not a second function — that the traversal tests pin.
 */
function contains(
  subPaths: readonly SubPath[],
  point: Point,
  fillRule: 'nonzero' | 'evenodd',
  outset = 0,
  tolerance = 0,
): boolean {
  return (
    distanceToSubPaths(subPaths, point, fillRule, outset, tolerance) <=
    tolerance
  );
}

describe('distanceToSubPaths — a straight-edged contour', () => {
  it('holds its interior and refuses everything outside it', () => {
    expect(contains([BOX], { x: 50, y: 50 }, 'nonzero')).toBe(true);
    expect(contains([BOX], { x: 150, y: 50 }, 'nonzero')).toBe(false);
    expect(contains([BOX], { x: 50, y: -1 }, 'nonzero')).toBe(false);
    expect(contains([BOX], { x: -1, y: -1 }, 'nonzero')).toBe(false);
  });

  it('refuses the notch between a star’s arms and holds the arm beside it', () => {
    const star = buildRadialContour({
      pointCount: 5,
      innerRatio: 0.382,
      width: 200,
      height: 200,
    })!;
    const middle = centroid(star);
    // A star alternates outer, inner, outer, … from the top vertex.
    const arm = star.vertices[0]!;
    const notch = star.vertices[1]!;

    expect(contains([star], middle, 'nonzero')).toBe(true);
    // Just short of an arm's tip is on the arm; just past it is not.
    expect(contains([star], along(middle, arm, 0.95), 'nonzero')).toBe(true);
    expect(contains([star], along(middle, arm, 1.05), 'nonzero')).toBe(false);
    // The notch's own direction: the shape stops AT the inner vertex, and the
    // space beyond it — between two arms, still well inside the star's box — is
    // not the star.
    expect(contains([star], along(middle, notch, 0.9), 'nonzero')).toBe(true);
    expect(contains([star], along(middle, notch, 1.4), 'nonzero')).toBe(false);
    expect(contains([star], along(middle, notch, 2.2), 'nonzero')).toBe(false);
  });

  it('refuses a point outside a polygon’s outline but inside its box', () => {
    const triangle = buildRadialContour({
      pointCount: 3,
      width: 100,
      height: 100,
    })!;
    const middle = centroid(triangle);
    const edgeMidpoint = {
      x: (triangle.vertices[1]!.x + triangle.vertices[2]!.x) / 2,
      y: (triangle.vertices[1]!.y + triangle.vertices[2]!.y) / 2,
    };

    expect(contains([triangle], middle, 'nonzero')).toBe(true);
    expect(
      contains([triangle], along(middle, edgeMidpoint, 0.95), 'nonzero'),
    ).toBe(true);
    expect(
      contains([triangle], along(middle, edgeMidpoint, 1.05), 'nonzero'),
    ).toBe(false);
    // A triangle inscribed in its box leaves the top-left box corner empty.
    expect(contains([triangle], { x: 1, y: 1 }, 'nonzero')).toBe(false);
  });
});

describe('distanceToSubPaths — curves', () => {
  const ELLIPSE = ellipseToSubPath({ x: 0, y: 0, width: 100, height: 100 });

  it('holds the disc and refuses the box corner the disc does not reach', () => {
    expect(contains([ELLIPSE], { x: 50, y: 50 }, 'nonzero')).toBe(true);
    // (5,5) is inside the 100×100 box but ~13 units outside a circle of radius 50.
    expect(contains([ELLIPSE], { x: 5, y: 5 }, 'nonzero')).toBe(false);
  });

  it('resolves the boundary to a tenth of a unit all the way round', () => {
    // A polyline approximation coarse enough to be cheap (16 chords per quarter)
    // cuts the corner by ~0.06 units; this pins the answer an order tighter, in
    // every direction, so the curve has to be solved rather than sampled.
    for (let degrees = 0; degrees < 360; degrees += 3) {
      const radians = (degrees * Math.PI) / 180;
      const at = (radius: number): Point => ({
        x: 50 + radius * Math.cos(radians),
        y: 50 + radius * Math.sin(radians),
      });
      expect(contains([ELLIPSE], at(49.9), 'nonzero')).toBe(true);
      expect(contains([ELLIPSE], at(50.1), 'nonzero')).toBe(false);
    }
  });

  it('splits a thousandth of a unit at an anchor, where the curve is exact', () => {
    expect(contains([ELLIPSE], { x: 99.999, y: 50 }, 'nonzero')).toBe(true);
    expect(contains([ELLIPSE], { x: 100.001, y: 50 }, 'nonzero')).toBe(false);
    expect(contains([ELLIPSE], { x: 50, y: 0.001 }, 'nonzero')).toBe(true);
    expect(contains([ELLIPSE], { x: 50, y: -0.001 }, 'nonzero')).toBe(false);
  });
});

describe('distanceToSubPaths — holes', () => {
  // An outer 100×100 ring with an inner 40×40 ring at (30,30). `innerReversed`
  // is wound the other way, which is what makes it a hole under `nonzero` too.
  const outer = ring([
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ]);
  const innerReversed = ring([
    [30, 30],
    [30, 70],
    [70, 70],
    [70, 30],
  ]);
  const innerSameWay = ring([
    [30, 30],
    [70, 30],
    [70, 70],
    [30, 70],
  ]);

  it('passes a click through the hole under evenodd', () => {
    expect(contains([outer, innerSameWay], { x: 50, y: 50 }, 'evenodd')).toBe(
      false,
    );
    expect(contains([outer, innerSameWay], { x: 10, y: 50 }, 'evenodd')).toBe(
      true,
    );
  });

  it('passes a click through the hole under nonzero when the inner ring is wound back', () => {
    expect(contains([outer, innerReversed], { x: 50, y: 50 }, 'nonzero')).toBe(
      false,
    );
    expect(contains([outer, innerReversed], { x: 10, y: 50 }, 'nonzero')).toBe(
      true,
    );
  });

  it('leaves a shape without a hole alone — a co-wound inner ring is not a hole under nonzero', () => {
    expect(contains([outer, innerSameWay], { x: 50, y: 50 }, 'nonzero')).toBe(
      true,
    );
  });
});

describe('distanceToSubPaths — an open subpath', () => {
  // Three corners of a square, left open: the fourth edge is implied.
  const openTriangle = lineToSubPath([
    [0, 0],
    [100, 0],
    [100, 100],
  ]);

  it('is clickable across the area it visibly fills', () => {
    // Below the implied 0,0 → 100,100 closing edge is filled.
    expect(contains([openTriangle], { x: 80, y: 40 }, 'nonzero')).toBe(true);
    // Above it is not.
    expect(contains([openTriangle], { x: 20, y: 60 }, 'nonzero')).toBe(false);
  });

  it('draws no stroke along the segment it never draws', () => {
    // 2.8 units from the IMPLIED closing edge and 52 from every drawn one: a
    // 3-unit stroke reaches the drawn edges and not that one.
    expect(contains([openTriangle], { x: 48, y: 52 }, 'nonzero', 3)).toBe(
      false,
    );
    expect(contains([openTriangle], { x: 50, y: -2 }, 'nonzero', 3)).toBe(true);
  });

  it('is still MEASURED from that segment, because the fill stops there', () => {
    // The same point, 2.8 units above the implied closing edge. No stroke
    // stands on that edge — but the region does end there, so an allowance
    // reaches it exactly as it would reach any other boundary.
    expect(
      distanceToSubPaths([openTriangle], { x: 48, y: 52 }, 'nonzero', 0, 10),
    ).toBeCloseTo(2 * Math.SQRT2, 6);
    expect(contains([openTriangle], { x: 48, y: 52 }, 'nonzero', 0, 3)).toBe(
      true,
    );
    expect(contains([openTriangle], { x: 48, y: 52 }, 'nonzero', 0, 2)).toBe(
      false,
    );
  });
});

describe('distanceToSubPaths — the measurement itself', () => {
  it('is zero on the region and the straight line to it outside', () => {
    expect(distanceToSubPaths([BOX], { x: 50, y: 50 }, 'nonzero', 0, 100)).toBe(
      0,
    );
    expect(
      distanceToSubPaths([BOX], { x: 103, y: 50 }, 'nonzero', 0, 100),
    ).toBeCloseTo(3, 6);
    // Off a corner it is the straight line, not the larger of the two axes —
    // 3 and 4 away on the two axes is 5 away, not 4.
    expect(
      distanceToSubPaths([BOX], { x: 104, y: 103 }, 'nonzero', 0, 100),
    ).toBeCloseTo(5, 6);
  });

  it('credits a drawn segment with its stroke rather than adding a rule for it', () => {
    expect(
      distanceToSubPaths([BOX], { x: 103, y: 50 }, 'nonzero', 4, 100),
    ).toBe(0);
    expect(
      distanceToSubPaths([BOX], { x: 110, y: 50 }, 'nonzero', 4, 100),
    ).toBeCloseTo(6, 6);
  });

  it('measures a curve to the tolerance it was asked for, not its box', () => {
    const ellipse = ellipseToSubPath({ x: 0, y: 0, width: 100, height: 100 });
    // The box corner is 50·√2 − 50 past a circle of radius 50. Flattening is a
    // hundredth of the distance in play, so that is the error it may carry.
    const exact = 50 * Math.SQRT2 - 50;
    const measured = distanceToSubPaths(
      [ellipse],
      { x: 100, y: 100 },
      'nonzero',
      0,
      25,
    );
    expect(Math.abs(measured - exact)).toBeLessThanOrEqual(0.25);
  });

  it('measures a subpath with no area at all along its length', () => {
    const hair = lineToSubPath([
      [0, 0],
      [100, 0],
    ]);
    expect(distanceToSubPaths([hair], { x: 50, y: 0 }, 'nonzero', 0, 20)).toBe(
      0,
    );
    expect(
      distanceToSubPaths([hair], { x: 50, y: 4 }, 'nonzero', 0, 20),
    ).toBeCloseTo(4, 6);
    expect(
      distanceToSubPaths([hair], { x: 108, y: 0 }, 'nonzero', 0, 20),
    ).toBeCloseTo(8, 6);
  });

  it('reports Infinity beyond the distance it was asked to look', () => {
    expect(
      distanceToSubPaths([BOX], { x: 103, y: 50 }, 'nonzero', 0, 4),
    ).toBeCloseTo(3, 6);
    expect(distanceToSubPaths([BOX], { x: 103, y: 50 }, 'nonzero', 0, 2)).toBe(
      Infinity,
    );
    // A segment whose own BOX holds the point though the segment is nowhere
    // near it: nothing can be skipped, so the ceiling itself is what refuses
    // the answer rather than a number nobody asked for.
    const diagonal = lineToSubPath([
      [0, 0],
      [100, 100],
    ]);
    expect(
      distanceToSubPaths([diagonal], { x: 100, y: 0 }, 'nonzero', 0, 200),
    ).toBeCloseTo(50 * Math.SQRT2, 6);
    expect(
      distanceToSubPaths([diagonal], { x: 100, y: 0 }, 'nonzero', 0, 5),
    ).toBe(Infinity);
    // Zero reach and no stroke: nothing outside the outline qualifies.
    expect(distanceToSubPaths([BOX], { x: 103, y: 50 }, 'nonzero', 0, 0)).toBe(
      Infinity,
    );
    // But a point ON the outline is at distance zero, and zero is within zero —
    // the ceiling decides the ANSWER and never whether to look.
    expect(distanceToSubPaths([BOX], { x: 100, y: 50 }, 'nonzero', 0, 0)).toBe(
      0,
    );
    // Asked without a ceiling, it measures.
    expect(distanceToSubPaths([BOX], { x: 103, y: 50 }, 'nonzero')).toBeCloseTo(
      3,
      6,
    );
  });
});

describe('distanceToSubPaths — the stroke band', () => {
  it('reaches exactly as far outside the outline as it is asked to', () => {
    expect(contains([BOX], { x: 103, y: 50 }, 'nonzero', 4)).toBe(true);
    expect(contains([BOX], { x: 105, y: 50 }, 'nonzero', 4)).toBe(false);
    expect(contains([BOX], { x: 103, y: 50 }, 'nonzero', 0)).toBe(false);
  });

  it('follows a curve rather than its box', () => {
    const ellipse = ellipseToSubPath({ x: 0, y: 0, width: 100, height: 100 });
    const diagonal = Math.SQRT1_2;
    // 2 units past the circle on the diagonal — inside a 4-unit band.
    expect(
      contains(
        [ellipse],
        { x: 50 + 52 * diagonal, y: 50 + 52 * diagonal },
        'nonzero',
        4,
      ),
    ).toBe(true);
    // The box corner is ~21 units past the circle — far outside it.
    expect(contains([ellipse], { x: 100, y: 100 }, 'nonzero', 4)).toBe(false);
  });

  it('reaches into a hole from its rim, because the rim is drawn', () => {
    const outer = ring([
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ]);
    const inner = ring([
      [30, 30],
      [30, 70],
      [70, 70],
      [70, 30],
    ]);
    expect(contains([outer, inner], { x: 32, y: 50 }, 'nonzero', 4)).toBe(true);
    expect(contains([outer, inner], { x: 50, y: 50 }, 'nonzero', 4)).toBe(
      false,
    );
  });
});

describe('distanceToSubPaths — degenerate input', () => {
  it('has no region at all when there is no contour', () => {
    expect(contains([], { x: 0, y: 0 }, 'nonzero')).toBe(false);
    expect(
      contains([{ vertices: [], closed: true }], { x: 0, y: 0 }, 'nonzero', 5),
    ).toBe(false);
  });

  it('a lone vertex still carries its stroke band', () => {
    const dot: SubPath = {
      vertices: [
        {
          x: 10,
          y: 10,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        },
      ],
      closed: false,
    };
    expect(contains([dot], { x: 12, y: 10 }, 'nonzero', 3)).toBe(true);
    expect(contains([dot], { x: 20, y: 10 }, 'nonzero', 3)).toBe(false);
  });

  it('terminates on a curve too small to have a scale of its own', () => {
    // Handles around 1e-320 are subnormal: a ten-thousandth of that bend
    // underflows to zero, and a subdivision count derived by DIVIDING by it is
    // Infinity — which a caller then counts up to, forever. An authored path can
    // carry numbers like this, and a pointer move must not hang on one.
    const speck: SubPath = {
      closed: false,
      vertices: [
        {
          x: 0,
          y: 0,
          handleIn: null,
          handleOut: { x: 1e-320, y: 1e-320 },
          vertexType: 'mirrored',
        },
        {
          x: 0,
          y: 0,
          handleIn: { x: -1e-320, y: -1e-320 },
          handleOut: null,
          vertexType: 'mirrored',
        },
      ],
    };
    expect(
      distanceToSubPaths([speck], { x: 3, y: 4 }, 'nonzero', 0, 20),
    ).toBeCloseTo(5, 6);
  });

  it('refuses a non-finite probe', () => {
    expect(contains([BOX], { x: Number.NaN, y: 50 }, 'nonzero', 4)).toBe(false);
    expect(contains([BOX], { x: Infinity, y: 50 }, 'nonzero', 4)).toBe(false);
  });
});
