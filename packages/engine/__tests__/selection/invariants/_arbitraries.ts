import { fc } from '@fast-check/vitest';
import {
  concatAffine,
  rotationAffine,
  translateAffine,
  type Affine2D,
  type Point,
} from '../../../src/geometry';
import type { TransformComponent } from '../../../src/nodes/types';
import type { ScopeSelectionBox } from '../../../src/selection/types';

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
    width: fc.double({
      min: 1,
      max: 400,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    height: fc.double({
      min: 1,
      max: 400,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    rotation: fc.double({
      min: -180,
      max: 180,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    skew: fc.double({
      min: -40,
      max: 40,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    flipHorizontal: fc.boolean(),
  });
}

/**
 * A complete transform accepted by both scene write paths. Position and size
 * are integral so the rect write policy cannot hide basis behaviour behind
 * pixel rounding; rotation intentionally spans several turns so persistence
 * has to choose the canonical signed representative.
 */
export function finitePersistableTransform(): fc.Arbitrary<TransformComponent> {
  return fc.record({
    x: fc.integer({ min: -500, max: 500 }),
    y: fc.integer({ min: -500, max: 500 }),
    width: fc.integer({ min: 3, max: 400 }),
    height: fc.integer({ min: 3, max: 400 }),
    rotation: fc.double({
      min: -1_080,
      max: 1_080,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    // Keeping well clear of the singular boundary makes every generated value
    // persistable by construction and leaves useful room for shrinking.
    skew: fc.double({
      min: -75,
      max: 75,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    flipHorizontal: fc.boolean(),
  });
}

const nonZeroSigned = (minMagnitude: number, maxMagnitude: number) =>
  fc
    .tuple(
      fc.double({
        min: minMagnitude,
        max: maxMagnitude,
        noNaN: true,
        noDefaultInfinity: true,
      }),
      fc.boolean(),
    )
    .map(([magnitude, negative]) => (negative ? -magnitude : magnitude));

/**
 * One visibly asymmetric member. No rectangle is square, skew is non-zero,
 * and rotation is offset from every integer (therefore from every multiple of
 * 45 degrees). Those constraints are constructed, never filtered.
 */
const asymmetricMember = fc
  .record({
    xJitter: fc.integer({ min: -30, max: 30 }),
    yJitter: fc.integer({ min: -30, max: 30 }),
    width: fc.integer({ min: 12, max: 180 }),
    aspectDelta: fc.integer({ min: 3, max: 80 }),
    rotationBase: fc.integer({ min: -170, max: 170 }),
    skew: nonZeroSigned(0.5, 55),
    flipHorizontal: fc.boolean(),
  })
  .map(
    ({
      xJitter,
      yJitter,
      width,
      aspectDelta,
      rotationBase,
      skew,
      flipHorizontal,
    }) => ({
      xJitter,
      yJitter,
      transform: {
        x: 0,
        y: 0,
        width,
        height: width + aspectDelta,
        rotation: rotationBase + 0.375,
        skew,
        flipHorizontal,
      } satisfies TransformComponent,
    }),
  );

/** Asymmetric 1–6 member bodies with guaranteed distinct, lopsided centres. */
export function asymmetricScopeMembers(): fc.Arbitrary<
  readonly TransformComponent[]
> {
  return fc
    .array(asymmetricMember, { minLength: 1, maxLength: 6 })
    .map((members) =>
      members.map(({ xJitter, yJitter, transform }, index) => ({
        ...transform,
        x: xJitter + index * 241,
        y: yJitter + index * 97 + index * index * 13,
      })),
    );
}

/** An arbitrary finite pivot far enough from the origin to expose pivot drift. */
export function finitePivot(): fc.Arbitrary<Point> {
  return fc.record({
    x: fc.double({ min: -900, max: 900, noNaN: true, noDefaultInfinity: true }),
    y: fc.double({ min: -900, max: 900, noNaN: true, noDefaultInfinity: true }),
  });
}

/** A non-zero turn. Keeping it inside one signed turn improves shrinking. */
export function nonZeroRotationDelta(): fc.Arbitrary<number> {
  return nonZeroSigned(0.25, 179.5);
}

export interface OrientedResizeFixture {
  readonly member: TransformComponent;
  readonly box: ScopeSelectionBox;
}

/**
 * A resize fixture whose chrome is never at a 45-degree seam and whose member
 * always starts skewed. Mirroring remains generated in both states.
 */
export function orientedResizeFixture(): fc.Arbitrary<OrientedResizeFixture> {
  return fc
    .record({
      member: asymmetricMember,
      boxX: fc.integer({ min: -400, max: 400 }),
      boxY: fc.integer({ min: -400, max: 400 }),
      boxWidth: fc.integer({ min: 40, max: 500 }),
      boxHeight: fc.integer({ min: 40, max: 500 }),
      boxRotationBase: fc.integer({ min: -170, max: 170 }),
    })
    .map(({ member, boxX, boxY, boxWidth, boxHeight, boxRotationBase }) => ({
      member: {
        ...member.transform,
        x: member.xJitter,
        y: member.yJitter,
      },
      box: {
        width: boxWidth,
        height: boxHeight,
        boxToParent: concatAffine(
          translateAffine(boxX, boxY),
          rotationAffine(boxRotationBase + 0.375),
        ),
      },
    }));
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
      fixedX: fc.double({
        min: -600,
        max: 600,
        noNaN: true,
        noDefaultInfinity: true,
      }),
      fixedY: fc.double({
        min: -600,
        max: 600,
        noNaN: true,
        noDefaultInfinity: true,
      }),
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
