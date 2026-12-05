import { describe, expect, it } from 'vitest';
import { rotateScope } from '../../src/selection/rotateScope';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import {
  concatAffine,
  decomposeAffine,
  mapAffinePoint,
  IDENTITY_AFFINE,
  type Affine2D,
  type Bounds,
} from '../../src/geometry';
import {
  ORIENTED_PAIR,
  ORIENTED_PAIR_AABB,
  ORIENTED_PAIR_AABB_CENTRE,
  ORIENTED_PAIR_FRAME_CENTRE,
  ORIENTED_PAIR_ORIENTATION,
  type MemberSpec,
} from './_orientedPair';
import {
  ROTATE_TWO_IN_ONE_PARENT,
  ROTATE_TWO_SCOPES,
} from './__goldens__/scopeTransforms';
import type { Scope } from '../../src/selection/types';
import type { TransformComponent } from '../../src/nodes/types';

/**
 * A scope whose `bounds` are HANDED IN.
 *
 * Bounds are handed in so a test fixture does not remeasure the selected members.
 * Every rotation declares its pivot separately: the caller, not `rotateScope`,
 * owns that gesture decision.
 */
function scopeFrom(
  members: readonly MemberSpec[],
  bounds: Bounds,
  orientation = 0,
): Scope {
  return {
    parentId: 'f1',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    bounds,
    orientation,
  };
}

/** A degenerate box AT a point for fixtures that need a bounds value. */
function boxAt(point: { x: number; y: number }): Bounds {
  return { x: point.x, y: point.y, width: 0, height: 0 };
}

/** Centre of the box a patch describes. */
function centerOf(patch: Partial<TransformComponent>) {
  return { x: patch.x! + patch.width! / 2, y: patch.y! + patch.height! / 2 };
}

describe('rotateScope', () => {
  it('rotates the pair centres and orientations without changing their separation (audit R1)', () => {
    const g = ROTATE_TWO_IN_ONE_PARENT;
    const scope = scopeFrom(g.members, boxAt(g.pivot));
    const patches = applyScopeTransform(
      scope,
      rotateScope(scope, { pivot: g.pivot, deltaDeg: g.deltaDeg }),
    );
    for (const expected of g.expectedCenters) {
      const c = centerOf(patches.get(expected.id)!);
      expect(c.x).toBeCloseTo(expected.x, 2);
      expect(c.y).toBeCloseTo(expected.y, 2);
    }
    for (const member of g.members) {
      expect(patches.get(member.id)!.rotation).toBeCloseTo(
        g.expectedRotation,
        6,
      );
    }
    const a = centerOf(patches.get('a')!);
    const b = centerOf(patches.get('b')!);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(300, 6);
  });

  it('keeps the pair rigid while the lone member spins in place (audit R5)', () => {
    const g = ROTATE_TWO_SCOPES;
    const pair = scopeFrom(g.scopeA.members, boxAt(g.scopeA.pivot));
    const lone = scopeFrom(g.scopeB.members, boxAt(g.scopeB.pivot));

    const pairPatches = applyScopeTransform(
      pair,
      rotateScope(pair, { pivot: g.scopeA.pivot, deltaDeg: g.deltaDeg }),
    );
    const lonePatches = applyScopeTransform(
      lone,
      rotateScope(lone, { pivot: g.scopeB.pivot, deltaDeg: g.deltaDeg }),
    );

    for (const e of g.scopeA.expectedCenters) {
      const c = centerOf(pairPatches.get(e.id)!);
      expect(c.x).toBeCloseTo(e.x, 2);
      expect(c.y).toBeCloseTo(e.y, 2);
    }
    for (const e of g.scopeB.expectedCenters) {
      const c = centerOf(lonePatches.get(e.id)!);
      expect(c.x).toBeCloseTo(e.x, 2);
      expect(c.y).toBeCloseTo(e.y, 2);
    }
  });

  it('turns about the explicit pivot', () => {
    const scope = scopeFrom(
      [{ id: 'a', x: 0, y: 0, width: 100, height: 100, rotation: 0 }],
      boxAt({ x: 50, y: 50 }),
    );
    const patches = applyScopeTransform(
      scope,
      rotateScope(scope, { pivot: { x: 0, y: 0 }, deltaDeg: 90 }),
    );
    const c = centerOf(patches.get('a')!);
    // The centre (50, 50) turned by +90 about (0, 0), positive being clockwise:
    // (-50, 50).
    expect(c.x).toBeCloseTo(-50, 6);
    expect(c.y).toBeCloseTo(50, 6);
  });
});

/** The discriminating fixture, as a scope. See `_orientedPair.ts` for why it is
 *  lopsided and why it sits at 30° rather than 45°. */
const ROTATED_PAIR = scopeFrom(
  ORIENTED_PAIR,
  ORIENTED_PAIR_AABB,
  ORIENTED_PAIR_ORIENTATION,
);

describe('rotateScope produces a rigid rotation', () => {
  it('carries no scale and no shear, whatever the delta', () => {
    // Deltas stay inside (-180, 180), the range `decomposeAffine` reports an
    // angle in, so the expectation is the delta itself and not a wrapped copy
    // of the implementation's own arithmetic.
    for (const deltaDeg of [-137, -30, -0.5, 0, 12.75, 90, 179]) {
      const matrix = rotateScope(ROTATED_PAIR, {
        pivot: ORIENTED_PAIR_AABB_CENTRE,
        deltaDeg,
      });
      const { rotation, skew, scaleX, scaleY } = decomposeAffine(matrix);
      expect(rotation, `delta ${deltaDeg}`).toBeCloseTo(deltaDeg, 9);
      expect(skew, `delta ${deltaDeg}`).toBeCloseTo(0, 9);
      expect(scaleX, `delta ${deltaDeg}`).toBeCloseTo(1, 9);
      expect(scaleY, `delta ${deltaDeg}`).toBeCloseTo(1, 9);
      if (deltaDeg === 0) expect(matrix).toEqual(IDENTITY_AFFINE);

      // At 30°, this lopsided scope's published box centre is about 43 units
      // from its frame centre. Only the supplied published-box pivot can stay.
      if (deltaDeg === 90) {
        const pivotImage = mapAffinePoint(matrix, ORIENTED_PAIR_AABB_CENTRE);
        expect(pivotImage.x).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.x, 5);
        expect(pivotImage.y).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.y, 5);

        const frameImage = mapAffinePoint(matrix, ORIENTED_PAIR_FRAME_CENTRE);
        expect(
          Math.hypot(
            frameImage.x - ORIENTED_PAIR_FRAME_CENTRE.x,
            frameImage.y - ORIENTED_PAIR_FRAME_CENTRE.y,
          ),
        ).toBeGreaterThan(1);
      }
    }
  });

  it('fixes the supplied pivot, whatever the delta', () => {
    const pivot = ORIENTED_PAIR_AABB_CENTRE;
    for (const deltaDeg of [-73, 17, 180]) {
      const image = mapAffinePoint(
        rotateScope(ROTATED_PAIR, { pivot, deltaDeg }),
        pivot,
      );
      expect(image.x, `delta ${deltaDeg}`).toBeCloseTo(pivot.x, 6);
      expect(image.y, `delta ${deltaDeg}`).toBeCloseTo(pivot.y, 6);
    }
  });
});

describe('rotateScope compositions', () => {
  it('inverse turns about the same explicit pivot compose to identity', () => {
    const pivot = ORIENTED_PAIR_AABB_CENTRE;
    const forward = rotateScope(ROTATED_PAIR, { pivot, deltaDeg: 47 });
    const backward = rotateScope(ROTATED_PAIR, { pivot, deltaDeg: -47 });
    expectAffineClose(concatAffine(backward, forward), IDENTITY_AFFINE, 9);
  });
});

describe('rotateScope is a pure read of the snapshot', () => {
  it('repeats the same explicit turn without writing to the scope', () => {
    const scope = scopeFrom(
      ORIENTED_PAIR,
      ORIENTED_PAIR_AABB,
      ORIENTED_PAIR_ORIENTATION,
    );
    Object.freeze(scope);
    Object.freeze(scope.members);
    for (const member of scope.members) Object.freeze(member.transform);

    const input = { pivot: ORIENTED_PAIR_AABB_CENTRE, deltaDeg: 30 };
    const first = rotateScope(scope, input);
    expect(scope.orientation).toBe(ORIENTED_PAIR_ORIENTATION);
    const expected = { ...first };
    expect(rotateScope(scope, { ...input })).toEqual(expected);
    expect(scope.orientation).toBe(ORIENTED_PAIR_ORIENTATION);
  });
});

function expectAffineClose(
  actual: Affine2D,
  expected: Affine2D,
  precision: number,
) {
  for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
    expect(actual[key]).toBeCloseTo(expected[key], precision);
  }
}
