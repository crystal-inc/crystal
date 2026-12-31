import { difference, intersection, union, xor, type Geom } from 'polyclip-ts';
import type { PathComponent } from '../nodes/types';
import { linearizeSubPath, resultToSubPaths } from './boolean';

const OPERATIONS = {
  union,
  subtract: difference,
  intersect: intersection,
  exclude: xor,
} as const;

/**
 * The boolean result of whole shapes, the first one the base that `subtract` cuts the others
 * from. A shape of several outlines counts as one, so its holes and separate parts survive.
 * A shape with nothing to combine with comes back as it was; otherwise curves become polygons.
 */
export function combineShapes(
  shapes: readonly PathComponent[],
  operation: keyof typeof OPERATIONS,
): PathComponent {
  const [base, ...others] = shapes;
  if (!base || others.length === 0)
    return base ?? { subPaths: [], fillRule: 'nonzero' };
  const result = OPERATIONS[operation](enclosed(base), ...others.map(enclosed));
  return { subPaths: resultToSubPaths(result), fillRule: 'evenodd' };
}

/** What a shape's outlines enclose together. */
function enclosed({ subPaths, fillRule }: PathComponent): Geom {
  const outlines = subPaths
    .map((subPath) => linearizeSubPath(subPath))
    .filter((ring) => ring.length > 2);
  const [first, ...rest] = outlines.map((ring): Geom => [[ring]]);
  if (!first) return [];
  // Under `nonzero` outlines drawn the same way round add up; one drawn the other way is a hole.
  const addUp =
    fillRule === 'nonzero' &&
    new Set(outlines.map((ring) => turn(ring) > 0)).size === 1;
  return (addUp ? union : xor)(first, ...rest);
}

/** Positive or negative by the way round an outline is drawn. */
function turn(ring: readonly (readonly [number, number])[]): number {
  return ring.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length]!;
    return sum + x * nextY - nextX * y;
  }, 0);
}
