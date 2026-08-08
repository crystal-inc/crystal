import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  concatAffine,
  decomposeAffine,
  mapAffinePoint,
  transformAffine,
  IDENTITY_AFFINE,
  type Affine2D,
  type Point,
} from '../../../src/geometry';
import type { TransformComponent } from '../../../src/nodes/types';
import { applyScopeTransform } from '../../../src/selection/applyScopeTransform';
import type { Scope } from '../../../src/selection/types';
import { canonicalAffine, scaleAboutPoint, storableTransform } from './_arbitraries';

const PATCH_FIELDS = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'skew',
  'flipHorizontal',
] as const;

/** Ceiling for the deliberately large runs in this file. */
const LARGE_RUN_TIMEOUT_MS = 120_000;

/** A scope of directly-selected members — nothing carried, so every frame is
 *  the scope's own parent. */
function membersOnlyScope(members: readonly TransformComponent[]): Scope {
  return {
    parentId: null,
    members: members.map((transform, index) => ({ id: `m${index}`, transform })),
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation: 0,
  };
}

/**
 * `applyScopeTransform` EXACTLY as it stood before frames existed: pre-multiply,
 * decompose, recover the box from its centre.
 *
 * A duplicate of the production body, deliberately — it is the oracle the
 * migration is measured against, and an oracle that reached for the function
 * under test would be measuring nothing. It is also the reason this file
 * compares whole PATCHES rather than a matrix identity: what has to be
 * unchanged is the numbers the gestures write, and a matrix identity asserted
 * against a hand-written `I` stays true even if the production function stops
 * handing selected members an identity frame, which is the one thing it exists
 * to catch.
 */
function premultiplied(
  scope: Scope,
  matrix: Affine2D,
): Map<string, Partial<TransformComponent>> {
  const patches = new Map<string, Partial<TransformComponent>>();
  for (const { id, transform } of scope.members) {
    const composed = concatAffine(matrix, transformAffine(transform));
    const { rotation, skew, scaleX, scaleY } = decomposeAffine(composed);
    const width = transform.width * Math.abs(scaleX);
    const height = transform.height * scaleY;
    const centre = mapAffinePoint(composed, {
      x: transform.width / 2,
      y: transform.height / 2,
    });
    patches.set(id, {
      x: centre.x - width / 2,
      y: centre.y - height / 2,
      width,
      height,
      rotation,
      skew,
      flipHorizontal: scaleX < 0,
    });
  }
  return patches;
}

/**
 * The migration's safety argument, as a property rather than as a claim.
 *
 * `applyScopeTransform` stopped pre-multiplying (`M · L`) and started
 * CONJUGATING through each member's frame (`A⁻¹ · M · A · L`). Every member that
 * existed before the change is directly selected and therefore has `A = I`, so
 * every number the resize and rotate gestures produce — and every frozen golden
 * measured from them — must be untouched. "Must be untouched" here means
 * bit-for-bit, not within a tolerance: a migration that shifted the last few
 * bits would make the goldens pass on rounding rather than on agreement, and the
 * next one would have nothing left to check against.
 *
 * The exactness is not a coincidence of this repo's arithmetic, it is a
 * consequence of two facts about `affine.ts`: `invertAffine(I)` divides by a
 * determinant of exactly 1, and every cell of `concatAffine(I, X)` is
 * `1·v + 0·w`, which is `v`. Both are worth pinning because both are properties
 * of an implementation somebody may reasonably want to change.
 *
 * 200 000 runs, because the claim is about the arithmetic rather than about a
 * shape: what could break it is a single input where the two expressions round
 * apart, and the only way to look for one of those is to look at a great many.
 */
describe('a selected member is transformed exactly as the pre-multiplication did', () => {
  it.prop(
    [canonicalAffine(), fc.array(storableTransform(), { minLength: 1, maxLength: 3 })],
    { numRuns: 200_000 },
  )(
    'agrees bit-for-bit on every field of every patch',
    (matrix, members) => {
      const scope = membersOnlyScope(members);
      const actual = applyScopeTransform(scope, matrix);
      const expected = premultiplied(scope, matrix);

      const identical =
        actual.size === expected.size &&
        [...expected].every(([id, want]) => {
          const got = actual.get(id);
          return got !== undefined && PATCH_FIELDS.every((field) => Object.is(got[field], want[field]));
        });
      expect(identical).toBe(true);
    },
    // Two hundred thousand runs take several seconds on their own and rather
    // more when the rest of the suite is running beside them. The default 5 s
    // ceiling is for a test that hangs, not for one that is deliberately this
    // large.
    LARGE_RUN_TIMEOUT_MS,
  );
});

/** A scope holding one container and the chain of boxes nested inside it. */
function nestedScope(
  container: TransformComponent,
  carried: readonly TransformComponent[],
): Scope {
  return {
    parentId: null,
    members: [{ id: 'container', transform: container }],
    carried: carried.map((transform, index) => ({
      id: `carried${index}`,
      containerId: index === 0 ? 'container' : `carried${index - 1}`,
      transform,
    })),
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation: 0,
  };
}

/** Where a box's corners sit in the scope's space, given the boxes it is nested
 *  inside, outermost first — the scene graph's own nesting rule. */
function cornersInScope(
  chain: readonly TransformComponent[],
  box: TransformComponent,
): Point[] {
  let frame: Affine2D = IDENTITY_AFFINE;
  for (const ancestor of chain) frame = concatAffine(frame, transformAffine(ancestor));
  const placed = concatAffine(frame, transformAffine(box));
  return [
    { x: 0, y: 0 },
    { x: box.width, y: 0 },
    { x: box.width, y: box.height },
    { x: 0, y: box.height },
  ].map((corner) => mapAffinePoint(placed, corner));
}

/**
 * What "carrying a subtree" MEANS, stated as a law instead of as a handful of
 * coordinates: wherever the matrix sends a container, everything inside it goes
 * with it, exactly.
 *
 * Two properties of the pipeline make it worth stating this way. A carried
 * member's own patch is expressed in its container's space, and its container
 * MOVED — so the only frame-free way to say whether it landed correctly is to
 * put both the before and the after back into the scope's space and compare them
 * there. And the discriminating cases are precisely the ones no fixture written
 * by hand tends to include: a fixed point that is not the container's own
 * origin, a container that is turned, and a member that is already sheared or
 * mirrored.
 */
describe('a carried subtree lands exactly where the matrix sends it', () => {
  it.prop(
    [scaleAboutPoint(), storableTransform(), fc.array(storableTransform(), { minLength: 1, maxLength: 3 })],
    { numRuns: 2_000 },
  )('every carried box is the image of the box it started as', (matrix, container, carried) => {
    const patches = applyScopeTransform(nestedScope(container, carried), matrix);
    const containerBox = patches.get('container') as TransformComponent;
    const carriedBoxes = carried.map(
      (_, index) => patches.get(`carried${index}`) as TransformComponent,
    );

    // A composed matrix that decomposes onto the singular boundary cannot be
    // rebuilt from box fields at all — the model refuses to store it. Such a
    // scope is out of scope for this law, not a counterexample to it.
    fc.pre(
      [containerBox, ...carriedBoxes].every(
        (box) => Math.abs(box.skew ?? 0) < 85 && box.width > 0 && box.height > 0,
      ),
    );

    for (const [index, member] of carried.entries()) {
      const before = index === 0 ? [container] : [container, ...carried.slice(0, index)];
      const after =
        index === 0 ? [containerBox] : [containerBox, ...carriedBoxes.slice(0, index)];

      const landed = cornersInScope(after, carriedBoxes[index]!);
      const wanted = cornersInScope(before, member).map((corner) =>
        mapAffinePoint(matrix, corner),
      );

      // Relative to the scope's own extent, so a member 500 units out is held to
      // the same accuracy as one at the origin.
      const scale = Math.max(
        1,
        ...wanted.flatMap((point) => [Math.abs(point.x), Math.abs(point.y)]),
      );
      for (const [corner, want] of wanted.entries()) {
        expect(Math.hypot(landed[corner]!.x - want.x, landed[corner]!.y - want.y)).toBeLessThan(
          scale * 1e-9,
        );
      }
    }
  });
});
