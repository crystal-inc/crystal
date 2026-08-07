import { describe, expect, it } from 'vitest';
import { rotateScope } from '../../src/selection/rotateScope';
import { scopePivot } from '../../src/selection/scopePivot';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import { decomposeAffine, mapAffinePoint, IDENTITY_AFFINE } from '../../src/geometry';
import {
  ORIENTED_PAIR,
  ORIENTED_PAIR_AABB_CENTRE,
  ORIENTED_PAIR_ORIENTATION,
  ORIENTED_PAIR_PIVOT,
  type MemberSpec,
} from './_orientedPair';
import { ROTATE_TWO_IN_ONE_PARENT, ROTATE_TWO_SCOPES } from './__goldens__/scopeTransforms';
import type { Scope } from '../../src/selection/types';
import type { TransformComponent } from '../../src/nodes/types';

/**
 * A scope carrying nothing but its members and its orientation.
 *
 * `bounds` is a ZERO BOX on purpose. The pivot comes from the members measured
 * in the scope's own frame, so a rotation that took the centre of `bounds`
 * instead would spin these cases around `(0, 0)` rather than agreeing with the
 * frozen audit values by luck.
 */
function scopeFrom(members: readonly MemberSpec[], orientation = 0): Scope {
  return {
    parentId: 'f1',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation,
  };
}

/** Centre of the box a patch describes. */
function centerOf(patch: Partial<TransformComponent>) {
  return { x: patch.x! + patch.width! / 2, y: patch.y! + patch.height! / 2 };
}

describe('rotateScope', () => {
  it('rotates two members in one scope as a rigid body (audit R1)', () => {
    const g = ROTATE_TWO_IN_ONE_PARENT;
    const scope = scopeFrom(g.members);
    const patches = applyScopeTransform(scope, rotateScope(scope, { deltaDeg: g.deltaDeg }));
    for (const expected of g.expectedCenters) {
      const c = centerOf(patches.get(expected.id)!);
      expect(c.x).toBeCloseTo(expected.x, 2);
      expect(c.y).toBeCloseTo(expected.y, 2);
    }
  });

  it('adds the delta to each member rotation (audit R1)', () => {
    const g = ROTATE_TWO_IN_ONE_PARENT;
    const scope = scopeFrom(g.members);
    const patches = applyScopeTransform(scope, rotateScope(scope, { deltaDeg: g.deltaDeg }));
    for (const m of g.members) {
      expect(patches.get(m.id)!.rotation).toBeCloseTo(g.expectedRotation, 6);
    }
  });

  it('keeps the pair rigid while the lone member spins in place (audit R5)', () => {
    const g = ROTATE_TWO_SCOPES;
    const pair = scopeFrom(g.scopeA.members);
    const lone = scopeFrom(g.scopeB.members);

    const pairPatches = applyScopeTransform(pair, rotateScope(pair, { deltaDeg: g.deltaDeg }));
    const lonePatches = applyScopeTransform(lone, rotateScope(lone, { deltaDeg: g.deltaDeg }));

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
    const scope = scopeFrom(g.members);
    const patches = applyScopeTransform(scope, rotateScope(scope, { deltaDeg: g.deltaDeg }));
    const a = centerOf(patches.get('a')!);
    const b = centerOf(patches.get('b')!);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(300, 6);
  });

  it('honours an explicit pivot override', () => {
    const scope = scopeFrom([{ id: 'a', x: 0, y: 0, width: 100, height: 100, rotation: 0 }]);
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
const ROTATED_PAIR = scopeFrom(ORIENTED_PAIR, ORIENTED_PAIR_ORIENTATION);

describe('rotateScope produces a rigid rotation', () => {
  it('carries no scale and no shear, whatever the delta', () => {
    // Deltas stay inside (-180, 180), the range `decomposeAffine` reports an
    // angle in, so the expectation is the delta itself and not a wrapped copy
    // of the implementation's own arithmetic.
    for (const deltaDeg of [-137, -30, -0.5, 0, 12.75, 90, 179]) {
      const { rotation, skew, scaleX, scaleY } = decomposeAffine(
        rotateScope(ROTATED_PAIR, { deltaDeg }),
      );
      expect(rotation, `delta ${deltaDeg}`).toBeCloseTo(deltaDeg, 9);
      expect(skew, `delta ${deltaDeg}`).toBeCloseTo(0, 9);
      expect(scaleX, `delta ${deltaDeg}`).toBeCloseTo(1, 9);
      expect(scaleY, `delta ${deltaDeg}`).toBeCloseTo(1, 9);
    }
  });

  it('is the identity at a delta of zero', () => {
    expect(rotateScope(ROTATED_PAIR, { deltaDeg: 0 })).toEqual(IDENTITY_AFFINE);
  });
});

/**
 * The pivot is the substance of this gesture, and the frozen audit values
 * cannot see it: they are all rotation-0 scopes, where the oriented box and the
 * parent-space AABB share a centre. These cases turn the pair instead.
 */
describe('rotateScope turns a scope about its ORIENTED pivot', () => {
  it('leaves the oriented pivot exactly where it is', () => {
    const matrix = rotateScope(ROTATED_PAIR, { deltaDeg: 90 });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_PIVOT);
    expect(image.x).toBeCloseTo(ORIENTED_PAIR_PIVOT.x, 5);
    expect(image.y).toBeCloseTo(ORIENTED_PAIR_PIVOT.y, 5);
  });

  it('MOVES the centre of the parent-space AABB', () => {
    // A rotation fixes exactly one point. If the matrix also held the AABB
    // centre still, the pivot would be that centre and the user would watch the
    // selection swing around a point outside the box they grabbed.
    const matrix = rotateScope(ROTATED_PAIR, { deltaDeg: 90 });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_AABB_CENTRE);
    const moved = Math.hypot(
      image.x - ORIENTED_PAIR_AABB_CENTRE.x,
      image.y - ORIENTED_PAIR_AABB_CENTRE.y,
    );
    expect(moved).toBeGreaterThan(1);
  });

  it('fixes the point `scopePivot` reports, whatever the delta', () => {
    const pivot = scopePivot(ROTATED_PAIR);
    for (const deltaDeg of [-73, 17, 180]) {
      const image = mapAffinePoint(rotateScope(ROTATED_PAIR, { deltaDeg }), pivot);
      expect(image.x, `delta ${deltaDeg}`).toBeCloseTo(pivot.x, 6);
      expect(image.y, `delta ${deltaDeg}`).toBeCloseTo(pivot.y, 6);
    }
  });
});

/**
 * THE DRIFT TEST. A gesture feeds the SAME frozen scope back on every
 * pointer-move frame, so the pivot never moves within one drag by construction.
 * Across drags it must not move either: rotating a scope about its pivot and
 * then measuring the RESULT has to give the same point back, or every release
 * and re-grab would walk the selection sideways.
 *
 * This is the property that separates the oriented pivot from the AABB centre
 * without naming either: the oriented box turns WITH the selection, so its
 * centre is carried along by the rotation, while an axis-aligned box is
 * remeasured against axes that did not turn and its centre slides.
 */
describe('rotateScope leaves the pivot where a re-measurement finds it', () => {
  it('survives a rotate-then-remeasure round trip', () => {
    const before = scopePivot(ROTATED_PAIR);
    const deltaDeg = 47;
    const patches = applyScopeTransform(ROTATED_PAIR, rotateScope(ROTATED_PAIR, { deltaDeg }));

    expect(patches.get('a')!.rotation).toBeCloseTo(ORIENTED_PAIR_ORIENTATION + deltaDeg, 9);

    const rotated: Scope = {
      ...ROTATED_PAIR,
      members: ROTATED_PAIR.members.map((m) => ({
        id: m.id,
        transform: { ...m.transform, ...patches.get(m.id)! },
      })),
      orientation: ORIENTED_PAIR_ORIENTATION + deltaDeg,
    };

    const after = scopePivot(rotated);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });
});

describe('rotateScope is a pure read of the snapshot', () => {
  it('never writes to the scope it is given', () => {
    const scope = scopeFrom(ORIENTED_PAIR, ORIENTED_PAIR_ORIENTATION);
    Object.freeze(scope);
    Object.freeze(scope.members);
    for (const member of scope.members) Object.freeze(member.transform);

    expect(() => rotateScope(scope, { deltaDeg: 30 })).not.toThrow();
    expect(scope.orientation).toBe(ORIENTED_PAIR_ORIENTATION);
  });

  it('returns the same matrix when called repeatedly with the same delta', () => {
    const scope = scopeFrom(ORIENTED_PAIR, ORIENTED_PAIR_ORIENTATION);
    expect(rotateScope(scope, { deltaDeg: 30 })).toEqual(rotateScope(scope, { deltaDeg: 30 }));
  });
});
