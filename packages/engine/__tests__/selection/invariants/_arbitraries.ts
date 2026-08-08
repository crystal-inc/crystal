import { fc } from '@fast-check/vitest';
import type { Affine2D } from '../../../src/geometry';
import type { TransformComponent } from '../../../src/nodes/types';

/**
 * The magnitude below which `concatAffine` snaps a cell to exactly zero.
 *
 * Mirrored here rather than imported because `normalize` is private to
 * `geometry/affine.ts` and deliberately so — what this file needs is not the
 * constant but the PROPERTY it creates: every matrix the pipeline handles has
 * come out of `concatAffine`, so no cell of one is ever a nonzero value smaller
 * than this. An arbitrary that produced one would be generating a matrix the
 * production code cannot hold, and the bit-exactness claim below would be
 * measured against a shape that does not occur.
 */
const CONCAT_ZERO_SNAP = 1e-12;

/** A finite double in `[-bound, bound]`, snapped the way `concatAffine` snaps. */
function cell(bound: number): fc.Arbitrary<number> {
  return fc
    .double({ min: -bound, max: bound, noNaN: true, noDefaultInfinity: true })
    .map((value) => (Math.abs(value) < CONCAT_ZERO_SNAP ? 0 : value));
}

/**
 * An arbitrary affine in the shape the pipeline actually holds: finite, and
 * canonical in the sense above. Nothing here guarantees invertibility — the
 * conjugation identity this file pins does not need it.
 */
export function canonicalAffine(): fc.Arbitrary<Affine2D> {
  return fc.record({
    a: cell(8),
    b: cell(8),
    c: cell(8),
    d: cell(8),
    tx: cell(4000),
    ty: cell(4000),
  });
}

/**
 * A transform a node can actually store.
 *
 * Sizes are strictly positive: a zero-extent box has no ratio between its old
 * and new side lengths, which is the one thing the carried-subtree law below
 * has to divide by. Skew stays well inside `MAX_ABS_SKEW_DEG` so a composed
 * matrix does not land on the singular boundary and make a tolerance argument
 * about conditioning rather than about correctness.
 */
export function storableTransform(): fc.Arbitrary<TransformComponent> {
  return fc.record({
    x: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
    y: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
    width: fc.double({ min: 1, max: 400, noNaN: true, noDefaultInfinity: true }),
    height: fc.double({ min: 1, max: 400, noNaN: true, noDefaultInfinity: true }),
    rotation: fc.double({ min: -180, max: 180, noNaN: true, noDefaultInfinity: true }),
    skew: fc.double({ min: -40, max: 40, noNaN: true, noDefaultInfinity: true }),
    flipHorizontal: fc.boolean(),
  });
}

/**
 * A scale about a fixed point — the matrix every resize gesture produces, and
 * the only family the carried subtree is ever driven by.
 *
 * Factors keep away from zero in both directions so the family covers mirroring
 * without covering collapse; `resizeScope` holds its own factors off zero for
 * the same reason.
 */
export function scaleAboutPoint(): fc.Arbitrary<Affine2D> {
  const factor = fc
    .double({ min: 0.25, max: 4, noNaN: true, noDefaultInfinity: true })
    .chain((magnitude) =>
      fc.boolean().map((negative) => (negative ? -magnitude : magnitude)),
    );
  return fc
    .record({
      fixedX: fc.double({ min: -600, max: 600, noNaN: true, noDefaultInfinity: true }),
      fixedY: fc.double({ min: -600, max: 600, noNaN: true, noDefaultInfinity: true }),
      sx: factor,
      sy: factor,
    })
    .map(({ fixedX, fixedY, sx, sy }) => ({
      a: sx,
      b: 0,
      c: 0,
      d: sy,
      tx: fixedX - fixedX * sx,
      ty: fixedY - fixedY * sy,
    }));
}
