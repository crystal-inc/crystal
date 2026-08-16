import { describe, it, expect } from 'vitest';
import { subPathsContainPoint } from '../../src/paths/hitGeometry';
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

describe('subPathsContainPoint — a straight-edged contour', () => {
  it('holds its interior and refuses everything outside it', () => {
    expect(subPathsContainPoint([BOX], { x: 50, y: 50 }, 'nonzero')).toBe(true);
    expect(subPathsContainPoint([BOX], { x: 150, y: 50 }, 'nonzero')).toBe(false);
    expect(subPathsContainPoint([BOX], { x: 50, y: -1 }, 'nonzero')).toBe(false);
    expect(subPathsContainPoint([BOX], { x: -1, y: -1 }, 'nonzero')).toBe(false);
  });

  it('refuses the notch between a star’s arms and holds the arm beside it', () => {
    const star = buildRadialContour({
      pointCount: 5,
      innerRatio: 0.382,
      width: 200,
      height: 200,
    })!;
    expect(star).not.toBeNull();
    const middle = centroid(star);
    // A star alternates outer, inner, outer, … from the top vertex.
    const arm = star.vertices[0]!;
    const notch = star.vertices[1]!;

    expect(subPathsContainPoint([star], middle, 'nonzero')).toBe(true);
    // Just short of an arm's tip is on the arm; just past it is not.
    expect(subPathsContainPoint([star], along(middle, arm, 0.95), 'nonzero')).toBe(true);
    expect(subPathsContainPoint([star], along(middle, arm, 1.05), 'nonzero')).toBe(false);
    // The notch's own direction: the shape stops AT the inner vertex, and the
    // space beyond it — between two arms, still well inside the star's box — is
    // not the star.
    expect(subPathsContainPoint([star], along(middle, notch, 0.9), 'nonzero')).toBe(true);
    expect(subPathsContainPoint([star], along(middle, notch, 1.4), 'nonzero')).toBe(false);
    expect(subPathsContainPoint([star], along(middle, notch, 2.2), 'nonzero')).toBe(false);
  });

  it('refuses a point outside a polygon’s outline but inside its box', () => {
    const triangle = buildRadialContour({
      pointCount: 3,
      width: 100,
      height: 100,
    })!;
    expect(triangle).not.toBeNull();
    const middle = centroid(triangle);
    const edgeMidpoint = {
      x: (triangle.vertices[1]!.x + triangle.vertices[2]!.x) / 2,
      y: (triangle.vertices[1]!.y + triangle.vertices[2]!.y) / 2,
    };

    expect(subPathsContainPoint([triangle], middle, 'nonzero')).toBe(true);
    expect(subPathsContainPoint([triangle], along(middle, edgeMidpoint, 0.95), 'nonzero')).toBe(true);
    expect(subPathsContainPoint([triangle], along(middle, edgeMidpoint, 1.05), 'nonzero')).toBe(false);
    // A triangle inscribed in its box leaves the top-left box corner empty.
    expect(subPathsContainPoint([triangle], { x: 1, y: 1 }, 'nonzero')).toBe(false);
  });
});

describe('subPathsContainPoint — curves', () => {
  const ELLIPSE = ellipseToSubPath({ x: 0, y: 0, width: 100, height: 100 });

  it('holds the disc and refuses the box corner the disc does not reach', () => {
    expect(subPathsContainPoint([ELLIPSE], { x: 50, y: 50 }, 'nonzero')).toBe(true);
    // (5,5) is inside the 100×100 box but ~13 units outside a circle of radius 50.
    expect(subPathsContainPoint([ELLIPSE], { x: 5, y: 5 }, 'nonzero')).toBe(false);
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
      expect(subPathsContainPoint([ELLIPSE], at(49.9), 'nonzero')).toBe(true);
      expect(subPathsContainPoint([ELLIPSE], at(50.1), 'nonzero')).toBe(false);
    }
  });

  it('splits a thousandth of a unit at an anchor, where the curve is exact', () => {
    expect(subPathsContainPoint([ELLIPSE], { x: 99.999, y: 50 }, 'nonzero')).toBe(true);
    expect(subPathsContainPoint([ELLIPSE], { x: 100.001, y: 50 }, 'nonzero')).toBe(false);
    expect(subPathsContainPoint([ELLIPSE], { x: 50, y: 0.001 }, 'nonzero')).toBe(true);
    expect(subPathsContainPoint([ELLIPSE], { x: 50, y: -0.001 }, 'nonzero')).toBe(false);
  });
});

describe('subPathsContainPoint — holes', () => {
  // An outer 100×100 ring with an inner 40×40 ring at (30,30). `innerReversed`
  // is wound the other way, which is what makes it a hole under `nonzero` too.
  const outer = ring([[0, 0], [100, 0], [100, 100], [0, 100]]);
  const innerReversed = ring([[30, 30], [30, 70], [70, 70], [70, 30]]);
  const innerSameWay = ring([[30, 30], [70, 30], [70, 70], [30, 70]]);

  it('passes a click through the hole under evenodd', () => {
    expect(subPathsContainPoint([outer, innerSameWay], { x: 50, y: 50 }, 'evenodd')).toBe(false);
    expect(subPathsContainPoint([outer, innerSameWay], { x: 10, y: 50 }, 'evenodd')).toBe(true);
  });

  it('passes a click through the hole under nonzero when the inner ring is wound back', () => {
    expect(subPathsContainPoint([outer, innerReversed], { x: 50, y: 50 }, 'nonzero')).toBe(false);
    expect(subPathsContainPoint([outer, innerReversed], { x: 10, y: 50 }, 'nonzero')).toBe(true);
  });

  it('leaves a shape without a hole alone — a co-wound inner ring is not a hole under nonzero', () => {
    expect(subPathsContainPoint([outer, innerSameWay], { x: 50, y: 50 }, 'nonzero')).toBe(true);
  });
});

describe('subPathsContainPoint — an open subpath', () => {
  // Three corners of a square, left open: the fourth edge is implied.
  const openTriangle = lineToSubPath([
    [0, 0],
    [100, 0],
    [100, 100],
  ]);

  it('is clickable across the area it visibly fills', () => {
    // Below the implied 0,0 → 100,100 closing edge is filled.
    expect(subPathsContainPoint([openTriangle], { x: 80, y: 40 }, 'nonzero')).toBe(true);
    // Above it is not.
    expect(subPathsContainPoint([openTriangle], { x: 20, y: 60 }, 'nonzero')).toBe(false);
  });

  it('draws no stroke along the segment it never draws', () => {
    // 2.8 units from the IMPLIED closing edge and 52 from every drawn one: a
    // 3-unit stroke reaches the drawn edges and not that one.
    expect(subPathsContainPoint([openTriangle], { x: 48, y: 52 }, 'nonzero', 3)).toBe(false);
    expect(subPathsContainPoint([openTriangle], { x: 50, y: -2 }, 'nonzero', 3)).toBe(true);
  });
});

describe('subPathsContainPoint — the stroke band', () => {
  it('reaches exactly as far outside the outline as it is asked to', () => {
    expect(subPathsContainPoint([BOX], { x: 103, y: 50 }, 'nonzero', 4)).toBe(true);
    expect(subPathsContainPoint([BOX], { x: 105, y: 50 }, 'nonzero', 4)).toBe(false);
    expect(subPathsContainPoint([BOX], { x: 103, y: 50 }, 'nonzero', 0)).toBe(false);
  });

  it('follows a curve rather than its box', () => {
    const ellipse = ellipseToSubPath({ x: 0, y: 0, width: 100, height: 100 });
    const diagonal = Math.SQRT1_2;
    // 2 units past the circle on the diagonal — inside a 4-unit band.
    expect(
      subPathsContainPoint([ellipse], { x: 50 + 52 * diagonal, y: 50 + 52 * diagonal }, 'nonzero', 4),
    ).toBe(true);
    // The box corner is ~21 units past the circle — far outside it.
    expect(subPathsContainPoint([ellipse], { x: 100, y: 100 }, 'nonzero', 4)).toBe(false);
  });

  it('reaches into a hole from its rim, because the rim is drawn', () => {
    const outer = ring([[0, 0], [100, 0], [100, 100], [0, 100]]);
    const inner = ring([[30, 30], [30, 70], [70, 70], [70, 30]]);
    expect(subPathsContainPoint([outer, inner], { x: 32, y: 50 }, 'nonzero', 4)).toBe(true);
    expect(subPathsContainPoint([outer, inner], { x: 50, y: 50 }, 'nonzero', 4)).toBe(false);
  });
});

describe('subPathsContainPoint — degenerate input', () => {
  it('has no region at all when there is no contour', () => {
    expect(subPathsContainPoint([], { x: 0, y: 0 }, 'nonzero')).toBe(false);
    expect(
      subPathsContainPoint([{ vertices: [], closed: true }], { x: 0, y: 0 }, 'nonzero', 5),
    ).toBe(false);
  });

  it('a lone vertex still carries its stroke band', () => {
    const dot: SubPath = {
      vertices: [{ x: 10, y: 10, handleIn: null, handleOut: null, vertexType: 'straight' }],
      closed: false,
    };
    expect(subPathsContainPoint([dot], { x: 12, y: 10 }, 'nonzero', 3)).toBe(true);
    expect(subPathsContainPoint([dot], { x: 20, y: 10 }, 'nonzero', 3)).toBe(false);
  });

  it('refuses a non-finite probe', () => {
    expect(subPathsContainPoint([BOX], { x: Number.NaN, y: 50 }, 'nonzero', 4)).toBe(false);
    expect(subPathsContainPoint([BOX], { x: Infinity, y: 50 }, 'nonzero', 4)).toBe(false);
  });
});
