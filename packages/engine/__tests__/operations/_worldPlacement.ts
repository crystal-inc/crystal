import { expect } from 'vitest';
import { mapAffinePoint, nodeWorldAffine } from '../../src/geometry/affine';
import type { Point } from '../../src/geometry/types';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';

/**
 * A node's box corners in world space, straight from the composed chain.
 *
 * Deliberately NOT built from `getWorldTransform`: these tests check that
 * reparenting operations keep a node where it is drawn, and those operations are
 * themselves written in terms of `getWorldTransform`. Deriving the expected
 * value from the same function would let a decomposition bug cancel against an
 * operation bug and read as green. `nodeWorldAffine` is the independent ground
 * truth. It is what render-core composes too.
 */
export function worldCorners(graph: SceneGraphLike, id: string): Point[] {
  const node = graph.getNode(id);
  if (!node) throw new Error(`worldCorners: no node '${id}'`);
  const { width, height } = node.components.transform;
  const matrix = nodeWorldAffine(graph, id);
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ].map((corner) => mapAffinePoint(matrix, corner));
}

/** The world-space centre of a node's box, from the composed chain. */
export function worldCentre(graph: SceneGraphLike, id: string): Point {
  const node = graph.getNode(id);
  if (!node) throw new Error(`worldCentre: no node '${id}'`);
  const { width, height } = node.components.transform;
  return mapAffinePoint(nodeWorldAffine(graph, id), {
    x: width / 2,
    y: height / 2,
  });
}

/** Exact to floating-point noise, for placements that land on whole units. */
export const EXACT_TOLERANCE = 1e-9;

/**
 * How far a node may legitimately shift across ONE reparent.
 *
 * The graph snaps stored `x`/`y` to whole units (`roundTransform`), and under a
 * rotated ancestor the position that exactly preserves a node's placement is
 * generally fractional, so each axis can round by up to half a unit, i.e. half
 * a diagonal in the worst case. That is a floor imposed by pixel snapping, not
 * slack for the arithmetic. The worst case is reachable (both axes exactly on a
 * half), so `EXACT_TOLERANCE` is added for the noise in measuring it.
 *
 * It stays a meaningful bound because the failure these tests exist to catch is
 * of a completely different magnitude: measuring a local offset along WORLD axes
 * instead of the parent's displaces a node by a whole rotated multiple of its
 * offset; hundreds of units in these fixtures, not fractions of one.
 */
export const PIXEL_SNAP_TOLERANCE = Math.SQRT2 / 2 + EXACT_TOLERANCE;

export function expectSamePoints(
  got: readonly Point[],
  want: readonly Point[],
  tolerance = EXACT_TOLERANCE,
): void {
  expect(got).toHaveLength(want.length);
  got.forEach((point, index) => {
    expectSamePoint(point, want[index]!, tolerance);
  });
}

export function expectSamePoint(
  got: Point,
  want: Point,
  tolerance = EXACT_TOLERANCE,
): void {
  const distance = Math.hypot(got.x - want.x, got.y - want.y);
  expect(
    distance,
    `expected (${got.x}, ${got.y}) within ${tolerance} of (${want.x}, ${want.y})`,
  ).toBeLessThanOrEqual(tolerance);
}
