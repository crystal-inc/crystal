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
  it('rotates two members in one scope as a rigid body (audit R1)', () => {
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
  });

  it('adds the delta to each member rotation (audit R1)', () => {
    const g = ROTATE_TWO_IN_ONE_PARENT;
    const scope = scopeFrom(g.members, boxAt(g.pivot));
    const patches = applyScopeTransform(
      scope,
      rotateScope(scope, { pivot: g.pivot, deltaDeg: g.deltaDeg }),
    );
    for (const m of g.members) {
      expect(patches.get(m.id)!.rotation).toBeCloseTo(g.expectedRotation, 6);
    }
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

  it('preserves the distance between members — the rigid-body invariant', () => {
    const g = ROTATE_TWO_IN_ONE_PARENT;
    const scope = scopeFrom(g.members, boxAt(g.pivot));
    const patches = applyScopeTransform(
      scope,
      rotateScope(scope, { pivot: g.pivot, deltaDeg: g.deltaDeg }),
    );
    const a = centerOf(patches.get('a')!);
    const b = centerOf(patches.get('b')!);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(300, 6);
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
      const { rotation, skew, scaleX, scaleY } = decomposeAffine(
        rotateScope(ROTATED_PAIR, {
          pivot: ORIENTED_PAIR_AABB_CENTRE,
          deltaDeg,
        }),
      );
      expect(rotation, `delta ${deltaDeg}`).toBeCloseTo(deltaDeg, 9);
      expect(skew, `delta ${deltaDeg}`).toBeCloseTo(0, 9);
      expect(scaleX, `delta ${deltaDeg}`).toBeCloseTo(1, 9);
      expect(scaleY, `delta ${deltaDeg}`).toBeCloseTo(1, 9);
    }
  });

  it('is the identity at a delta of zero', () => {
    expect(
      rotateScope(ROTATED_PAIR, {
        pivot: ORIENTED_PAIR_AABB_CENTRE,
        deltaDeg: 0,
      }),
    ).toEqual(IDENTITY_AFFINE);
  });
});

/**
 * The frozen audit values cannot distinguish the pivot: their scopes have zero
 * rotation. This lopsided 30° fixture separates the published-box centre from
 * the members' frame centre by ~43 units.
 */
describe('rotateScope turns a scope about its explicit pivot', () => {
  it('leaves that pivot exactly where it is', () => {
    const matrix = rotateScope(ROTATED_PAIR, {
      pivot: ORIENTED_PAIR_AABB_CENTRE,
      deltaDeg: 90,
    });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_AABB_CENTRE);
    expect(image.x).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.x, 5);
    expect(image.y).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.y, 5);
  });

  it('MOVES the centre of the box measured in the members own frame', () => {
    // A rotation fixes exactly one point. If the matrix also held the frame
    // centre still, the pivot would be that point — which the measurement in
    // `__goldens__/scopeTransforms.ts` rules out, and which would put the
    // rotation centre away from the middle of the box the chrome draws.
    const matrix = rotateScope(ROTATED_PAIR, {
      pivot: ORIENTED_PAIR_AABB_CENTRE,
      deltaDeg: 90,
    });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_FRAME_CENTRE);
    const moved = Math.hypot(
      image.x - ORIENTED_PAIR_FRAME_CENTRE.x,
      image.y - ORIENTED_PAIR_FRAME_CENTRE.y,
    );
    expect(moved).toBeGreaterThan(1);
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
  it('never writes to the scope it is given', () => {
    const scope = scopeFrom(
      ORIENTED_PAIR,
      ORIENTED_PAIR_AABB,
      ORIENTED_PAIR_ORIENTATION,
    );
    Object.freeze(scope);
    Object.freeze(scope.members);
    for (const member of scope.members) Object.freeze(member.transform);

    expect(() =>
      rotateScope(scope, { pivot: ORIENTED_PAIR_AABB_CENTRE, deltaDeg: 30 }),
    ).not.toThrow();
    expect(scope.orientation).toBe(ORIENTED_PAIR_ORIENTATION);
  });

  it('returns the same matrix when called repeatedly with the same delta', () => {
    const scope = scopeFrom(
      ORIENTED_PAIR,
      ORIENTED_PAIR_AABB,
      ORIENTED_PAIR_ORIENTATION,
    );
    expect(
      rotateScope(scope, { pivot: ORIENTED_PAIR_AABB_CENTRE, deltaDeg: 30 }),
    ).toEqual(
      rotateScope(scope, { pivot: ORIENTED_PAIR_AABB_CENTRE, deltaDeg: 30 }),
    );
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
