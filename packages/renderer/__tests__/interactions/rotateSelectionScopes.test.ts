/**
 * `rotateSelectionScopes` — WHICH FIELDS a rigid turn writes.
 *
 * The rule used to be half-stated by a type: the function returned
 * `Partial<TransformSnapshot>`, a five-field relic that could not name `skew` or
 * `flipHorizontal` in the first place. That type is gone and both selection
 * gestures now speak the one patch vocabulary, so the restriction lives entirely
 * in the value — which means it has to be asserted, or a rotation that started
 * emitting a size would go unnoticed until a polyline visibly rescaled itself
 * mid-turn.
 *
 * The turn's GEOMETRY is measured against the frozen audit values in
 * `TransformInteraction.scopeRotate.test.ts`, end to end through the gesture.
 * This file is only about the shape of the patch and the rigid-body law that
 * shape rests on.
 */
import { describe, expect, it } from 'vitest';
import { IDENTITY_AFFINE } from '@repo/engine/geometry';
import type { Scope } from '@repo/engine/selection';
import type { TransformComponent } from '@repo/engine/nodes';
import { rotateSelectionScopes } from '../../src/interactions/gestures/rotateSelectionScopes';

/** Two 100x100 squares under one parent, 300 apart — the pivot is the centre of
 *  their union and therefore NEITHER member's own centre, so a turn has to move
 *  both of them. */
const MEMBERS = [
  { id: 'a', x: 100, y: 100, width: 100, height: 100, rotation: 0 },
  { id: 'b', x: 400, y: 100, width: 100, height: 100, rotation: 0 },
] as const satisfies readonly (TransformComponent & { id: string })[];

const SCOPE: Scope = {
  parentId: 'f',
  members: MEMBERS.map((m) => ({ id: m.id, transform: { ...m } })),
  carried: [],
  parentWorld: IDENTITY_AFFINE,
  bounds: { x: 100, y: 100, width: 400, height: 100 },
  orientation: 0,
};

/** The centre of the box the handle rides, and the pivot of the union. */
const PIVOT = { x: 300, y: 150 };

/** A quarter turn: the cursor starts due east of the handle box and is dragged
 *  to due south. */
function quarterTurn(): Map<string, Partial<TransformComponent>> {
  return rotateSelectionScopes(
    [{ scope: SCOPE, pivot: PIVOT }],
    SCOPE,
    PIVOT,
    0,
    { x: PIVOT.x, y: PIVOT.y + 100 },
    false,
  ).updates;
}

function centreOf(
  patch: Partial<TransformComponent>,
  member: TransformComponent,
) {
  return {
    x: patch.x! + member.width / 2,
    y: patch.y! + member.height / 2,
  };
}

function distance(
  p: { x: number; y: number },
  q: { x: number; y: number },
): number {
  return Math.hypot(p.x - q.x, p.y - q.y);
}

describe('rotateSelectionScopes', () => {
  it('writes position and angle, and NOTHING else', () => {
    for (const [id, patch] of quarterTurn()) {
      // A rigid turn leaves a member's side lengths, the angle between its axes
      // and the sign of its determinant alone, so re-emitting `width`,
      // `height`, `skew` or `flipHorizontal` writes floating-point noise into
      // fields nobody moved — and a width off by 1e-14 rescales a polyline's
      // points, which is visible on screen.
      expect([...Object.keys(patch)].sort(), `patch for '${id}'`).toEqual([
        'rotation',
        'x',
        'y',
      ]);
    }
  });

  it('turns the whole scope as one rigid body about the union centre', () => {
    const patches = quarterTurn();

    for (const member of MEMBERS) {
      const patch = patches.get(member.id)!;
      expect(patch.rotation).toBeCloseTo(90, 9);
      // Each member keeps its distance from the pivot...
      expect(distance(centreOf(patch, member), PIVOT)).toBeCloseTo(150, 9);
    }

    const [a, b] = MEMBERS;
    const movedA = centreOf(patches.get(a.id)!, a);
    const movedB = centreOf(patches.get(b.id)!, b);
    // ...and its distance from the other, which is what "rigid" means.
    expect(distance(movedA, movedB)).toBeCloseTo(300, 9);
    // A quarter turn is not the identity: both centres left the horizontal they
    // started on, so a patch that reported the start position would fail here
    // rather than pass a symmetry.
    expect(movedA.y).not.toBeCloseTo(150, 3);
    expect(movedB.y).not.toBeCloseTo(150, 3);
  });
});
