import { describe, expect, it } from 'vitest';
import { rotateScope } from '../../src/selection/rotateScope';
import { scopePivot } from '../../src/selection/scopePivot';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import { resolveScopes } from '../../src/selection/resolveScopes';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../src/testing';
import { decomposeAffine, mapAffinePoint, IDENTITY_AFFINE, type Bounds } from '../../src/geometry';
import {
  ORIENTED_PAIR,
  ORIENTED_PAIR_AABB,
  ORIENTED_PAIR_AABB_CENTRE,
  ORIENTED_PAIR_FRAME_CENTRE,
  ORIENTED_PAIR_ORIENTATION,
  type MemberSpec,
} from './_orientedPair';
import { ROTATE_TWO_IN_ONE_PARENT, ROTATE_TWO_SCOPES } from './__goldens__/scopeTransforms';
import type { Scope } from '../../src/selection/types';
import type { TransformComponent } from '../../src/nodes/types';

/**
 * A scope whose `bounds` are HANDED IN.
 *
 * The pivot is the centre of that box, so every case below supplies it from the
 * frozen audit value or the hand-derived fixture — a degenerate box AT the
 * expected pivot, which pins the point exactly without recomputing the union the
 * way production would.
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

/** A degenerate box AT a point — its centre is that point, exactly. */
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
    const patches = applyScopeTransform(scope, rotateScope(scope, { deltaDeg: g.deltaDeg }));
    for (const expected of g.expectedCenters) {
      const c = centerOf(patches.get(expected.id)!);
      expect(c.x).toBeCloseTo(expected.x, 2);
      expect(c.y).toBeCloseTo(expected.y, 2);
    }
  });

  it('adds the delta to each member rotation (audit R1)', () => {
    const g = ROTATE_TWO_IN_ONE_PARENT;
    const scope = scopeFrom(g.members, boxAt(g.pivot));
    const patches = applyScopeTransform(scope, rotateScope(scope, { deltaDeg: g.deltaDeg }));
    for (const m of g.members) {
      expect(patches.get(m.id)!.rotation).toBeCloseTo(g.expectedRotation, 6);
    }
  });

  it('keeps the pair rigid while the lone member spins in place (audit R5)', () => {
    const g = ROTATE_TWO_SCOPES;
    const pair = scopeFrom(g.scopeA.members, boxAt(g.scopeA.pivot));
    const lone = scopeFrom(g.scopeB.members, boxAt(g.scopeB.pivot));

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
    const scope = scopeFrom(g.members, boxAt(g.pivot));
    const patches = applyScopeTransform(scope, rotateScope(scope, { deltaDeg: g.deltaDeg }));
    const a = centerOf(patches.get('a')!);
    const b = centerOf(patches.get('b')!);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(300, 6);
  });

  it('honours an explicit pivot override', () => {
    const scope = scopeFrom([{ id: 'a', x: 0, y: 0, width: 100, height: 100, rotation: 0 }], boxAt({ x: 50, y: 50 }));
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
const ROTATED_PAIR = scopeFrom(ORIENTED_PAIR, ORIENTED_PAIR_AABB, ORIENTED_PAIR_ORIENTATION);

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
 * The pivot is the substance of this gesture, and the frozen audit values cannot
 * see it: they are all rotation-0 scopes, where the axis-aligned union and the
 * box measured in the members' own frame share a centre. These cases turn the
 * lopsided 30° pair instead, where the two come apart by ~43 units.
 */
describe('rotateScope turns a scope about the centre of its axis-aligned union', () => {
  it('leaves that centre exactly where it is', () => {
    const matrix = rotateScope(ROTATED_PAIR, { deltaDeg: 90 });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_AABB_CENTRE);
    expect(image.x).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.x, 5);
    expect(image.y).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.y, 5);
  });

  it('MOVES the centre of the box measured in the members own frame', () => {
    // A rotation fixes exactly one point. If the matrix also held the frame
    // centre still, the pivot would be that point — which the measurement in
    // `__goldens__/scopeTransforms.ts` rules out, and which would put the
    // rotation centre away from the middle of the box the chrome draws.
    const matrix = rotateScope(ROTATED_PAIR, { deltaDeg: 90 });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_FRAME_CENTRE);
    const moved = Math.hypot(
      image.x - ORIENTED_PAIR_FRAME_CENTRE.x,
      image.y - ORIENTED_PAIR_FRAME_CENTRE.y,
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
 * THE PIVOT MOVES BETWEEN DRAGS, AND THAT IS THE MEASURED BEHAVIOUR.
 *
 * WITHIN one drag it cannot move: the gesture feeds the same frozen scope back
 * on every pointer-move frame, so the point is held by the snapshot's lifetime.
 * ACROSS drags it does. The pivot is the centre of an AXIS-ALIGNED union, and
 * those axes do not turn with the selection, so re-measuring after a rotation
 * finds a different box and a different centre. Release a lopsided turned
 * selection and grab it again and it will spin about somewhere else.
 *
 * This is pinned rather than merely tolerated, because the alternative — a box
 * that turns with the members, whose centre a rotation carries along — is
 * exactly what an earlier implementation used and what the reference tool was
 * then measured NOT to do (see `__goldens__/scopeTransforms.ts`). Without an
 * assertion here, "fixing" the drift would silently put that box back.
 */
describe('rotateScope and the pivot a later re-grab measures', () => {
  it('re-measures to a DIFFERENT point after the members have turned', () => {
    const before = scopePivot(ROTATED_PAIR);
    const deltaDeg = 47;
    const patches = applyScopeTransform(ROTATED_PAIR, rotateScope(ROTATED_PAIR, { deltaDeg }));

    expect(patches.get('a')!.rotation).toBeCloseTo(ORIENTED_PAIR_ORIENTATION + deltaDeg, 9);

    // A genuine re-grab: commit the turned members and resolve a fresh scope, so
    // the new bounds come from production rather than from this test.
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 1000, height: 1000, rotation: 0 },
      }),
      id: 'f1',
    });
    for (const member of ROTATED_PAIR.members) {
      const turned = { ...member.transform, ...patches.get(member.id)! };
      graph.addNode(
        { ...createNode('rect', { transform: turned }), id: member.id },
        'f1',
      );
    }
    const after = scopePivot(
      resolveScopes(
        ROTATED_PAIR.members.map((m) => m.id),
        graph,
      )[0]!,
    );

    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(1);
  });

  it('holds still for a lone member, whose union is centred on it at any angle', () => {
    // The drift above is a property of a LOPSIDED union, not of the rule. One
    // box's axis-aligned hull is centred on that box however it is turned, so
    // re-grabbing a single element finds the same pivot — which is why a lone
    // member spins in place drag after drag.
    const lone = scopeFrom(
      [{ id: 'a', x: 150, y: 150, width: 100, height: 100, rotation: 30 }],
      boxAt({ x: 200, y: 200 }),
      30,
    );
    const patches = applyScopeTransform(lone, rotateScope(lone, { deltaDeg: 47 }));

    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 1000, height: 1000, rotation: 0 },
      }),
      id: 'f1',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { ...lone.members[0]!.transform, ...patches.get('a')! },
        }),
        id: 'a',
      },
      'f1',
    );
    const after = scopePivot(resolveScopes(['a'], graph)[0]!);

    expect(after.x).toBeCloseTo(200, 9);
    expect(after.y).toBeCloseTo(200, 9);
  });
});

describe('rotateScope is a pure read of the snapshot', () => {
  it('never writes to the scope it is given', () => {
    const scope = scopeFrom(ORIENTED_PAIR, ORIENTED_PAIR_AABB, ORIENTED_PAIR_ORIENTATION);
    Object.freeze(scope);
    Object.freeze(scope.members);
    for (const member of scope.members) Object.freeze(member.transform);

    expect(() => rotateScope(scope, { deltaDeg: 30 })).not.toThrow();
    expect(scope.orientation).toBe(ORIENTED_PAIR_ORIENTATION);
  });

  it('returns the same matrix when called repeatedly with the same delta', () => {
    const scope = scopeFrom(ORIENTED_PAIR, ORIENTED_PAIR_AABB, ORIENTED_PAIR_ORIENTATION);
    expect(rotateScope(scope, { deltaDeg: 30 })).toEqual(rotateScope(scope, { deltaDeg: 30 }));
  });
});
