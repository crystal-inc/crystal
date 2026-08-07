import { describe, expect, it } from 'vitest';
import { MIN_RESIZE_SCALE, resizeScope } from '../../src/selection/resizeScope';
import { scopeFrameBounds } from '../../src/selection/scopeFrameBounds';
import { scopePivot } from '../../src/selection/scopePivot';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import { decodeCanonicalSkew } from '../../src/scene/transformSkewSchema';
import {
  IDENTITY_AFFINE,
  mapAffinePoint,
  mapAffineVector,
  rotationAffine,
  scaleAffine,
} from '../../src/geometry';
import {
  ORIENTED_PAIR,
  ORIENTED_PAIR_AABB_WEST_MID,
  ORIENTED_PAIR_FRAME_BOX,
  ORIENTED_PAIR_ORIENTATION,
  ORIENTED_PAIR_AABB,
  ORIENTED_PAIR_FRAME_CENTRE,
  type MemberSpec,
} from './_orientedPair';
import type { HandlePosition } from '../../src/geometry';
import type { Scope } from '../../src/selection/types';

const scope = (): Scope => ({
  parentId: 'f1',
  members: [
    { id: 'a', transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
    { id: 'b', transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 } },
  ],
  parentWorld: IDENTITY_AFFINE,
  bounds: { x: 0, y: 0, width: 400, height: 100 },
  orientation: 0,
});

describe('resizeScope', () => {
  it('scales members and the gap between them', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: 400, y: 0 }, anchor: 'opposite', coupling: 'free',
    }));
    // Bbox 400 -> 800, a doubling in the horizontal.
    expect(patches.get('a')!.width).toBeCloseTo(200, 6);
    expect(patches.get('b')!.x).toBeCloseTo(600, 6);
    expect(patches.get('a')!.height).toBeCloseTo(100, 6);
  });

  it('anchors the opposite edge — the left edge does not move when dragging east', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: 400, y: 0 }, anchor: 'opposite', coupling: 'free',
    }));
    expect(patches.get('a')!.x).toBeCloseTo(0, 6);
  });

  it('anchors the centre when asked, growing both ways', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: 200, y: 0 }, anchor: 'center', coupling: 'free',
    }));
    // Bbox 400 -> 800 about the centre x=200: the left edge goes from 0 to -200.
    expect(patches.get('a')!.x).toBeCloseTo(-200, 6);
  });

  it('applies one scale to both axes when coupling is uniform', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'se', delta: { x: 400, y: 0 }, anchor: 'opposite', coupling: 'uniform',
    }));
    expect(patches.get('a')!.width).toBeCloseTo(200, 6);
    expect(patches.get('a')!.height).toBeCloseTo(200, 6);
  });

  it('takes no keyboard state — anchor and coupling are the whole vocabulary', () => {
    const source = resizeScope.toString();
    expect(source).not.toMatch(/shift/i);
    expect(source).not.toMatch(/\balt\b/i);
  });
});

/**
 * A corner handle moves BOTH axes, so "the axis that moves drives the other" is
 * not yet an answer for it. The one above passes against a rule that always lets
 * X drive, and that rule makes a corner dragged straight DOWN under uniform
 * coupling do nothing at all — a dead gesture no case in the brief can see.
 */
describe('resizeScope couples a corner to whichever axis the user pushed harder', () => {
  it('grows both axes when a corner is dragged along Y alone', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'se', delta: { x: 0, y: 100 }, anchor: 'opposite', coupling: 'uniform',
    }));
    // Height 100 -> 200 is the factor 2; X contributed nothing, so it follows.
    expect(patches.get('a')!.width).toBeCloseTo(200, 6);
    expect(patches.get('a')!.height).toBeCloseTo(200, 6);
    expect(patches.get('b')!.x).toBeCloseTo(600, 6);
  });
});

/**
 * WHICH EDGE EACH HANDLE HOLDS STILL, written out independently of the direction
 * table the implementation reads. The cases above only ever drag east, so a
 * transposed or wrong-signed row for any of the other seven handles would sit
 * there unseen.
 *
 * Corners are given as unit coordinates of the union box (0..400 by 0..100): an
 * edge handle pins the two corners of the far EDGE, a corner handle pins the one
 * corner diagonally across.
 */
const HELD_STILL: ReadonlyArray<{
  readonly handle: HandlePosition;
  readonly corners: ReadonlyArray<readonly [number, number]>;
}> = [
  { handle: 'e', corners: [[0, 0], [0, 1]] },
  { handle: 'w', corners: [[1, 0], [1, 1]] },
  { handle: 'n', corners: [[0, 1], [1, 1]] },
  { handle: 's', corners: [[0, 0], [1, 0]] },
  { handle: 'ne', corners: [[0, 1]] },
  { handle: 'nw', corners: [[1, 1]] },
  { handle: 'se', corners: [[0, 0]] },
  { handle: 'sw', corners: [[1, 0]] },
];

describe('resizeScope anchors the far side of whichever handle is dragged', () => {
  it.each(HELD_STILL)('$handle', ({ handle, corners }) => {
    const s = scope();
    // Lopsided and non-zero on both axes, so no handle gets a free pass from a
    // component that happened to be nought.
    const matrix = resizeScope(s, {
      handle, delta: { x: 37, y: 53 }, anchor: 'opposite', coupling: 'free',
    });
    for (const [u, v] of corners) {
      const corner = { x: s.bounds.x + u * s.bounds.width, y: s.bounds.y + v * s.bounds.height };
      const image = mapAffinePoint(matrix, corner);
      expect(image.x, `${handle} (${u}, ${v})`).toBeCloseTo(corner.x, 9);
      expect(image.y, `${handle} (${u}, ${v})`).toBeCloseTo(corner.y, 9);
    }
    // …and the matrix actually did something, so "fixed" is a claim and not the
    // identity passing every row.
    expect(matrix).not.toEqual(IDENTITY_AFFINE);
  });
});

/**
 * The oriented fixture as a scope, carrying the axis-aligned union production
 * would publish.
 *
 * `resizeScope` must not read `bounds` at all — the box it measures comes from
 * the members in the scope's own frame — and that ban is enforced by a Proxy
 * further down rather than by starving the field. Supplying the real union is
 * what lets a case here compare the resize anchor against `scopePivot`, which
 * reads nothing else.
 */
function orientedScope(members: readonly MemberSpec[] = ORIENTED_PAIR): Scope {
  return {
    parentId: 'f1',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    parentWorld: IDENTITY_AFFINE,
    bounds: ORIENTED_PAIR_AABB,
    orientation: ORIENTED_PAIR_ORIENTATION,
  };
}

const frameToParent = rotationAffine(ORIENTED_PAIR_ORIENTATION);

/** A point of the scope-frame box, carried into parent space. */
const onFrameBox = (u: number, v: number) =>
  mapAffinePoint(frameToParent, {
    x: ORIENTED_PAIR_FRAME_BOX.x + u * ORIENTED_PAIR_FRAME_BOX.width,
    y: ORIENTED_PAIR_FRAME_BOX.y + v * ORIENTED_PAIR_FRAME_BOX.height,
  });

/** A drag of `alongX` units along the SCOPE's own X axis, expressed in parent
 *  space the way a gesture would hand it over. */
const dragAlongFrameX = (alongX: number) =>
  mapAffineVector(frameToParent, { x: alongX, y: 0 });

const FRAME_DRAG = 100;
const FRAME_SCALE =
  (ORIENTED_PAIR_FRAME_BOX.width + FRAME_DRAG) / ORIENTED_PAIR_FRAME_BOX.width;

/**
 * THE SUBSTANCE OF THE GESTURE. Every case above sits at orientation 0, where
 * the scope frame IS the parent frame and an implementation that scaled along
 * the parent's axes about the parent AABB's edge would pass the lot. A turned
 * selection is where the two separate: the handles ride the oriented box, so the
 * anchor is one of ITS edges and the growth runs along ITS axes.
 */
describe('resizeScope scales in the scope frame, not the parent frame', () => {
  it('holds the whole anchored EDGE of the oriented box still', () => {
    const s = orientedScope();
    const matrix = resizeScope(s, {
      handle: 'e', delta: dragAlongFrameX(FRAME_DRAG), anchor: 'opposite', coupling: 'free',
    });
    // Both ends, not just one: a rotation about the edge's midpoint would fix a
    // single point too.
    for (const [name, corner] of [
      ['north-west', onFrameBox(0, 0)],
      ['south-west', onFrameBox(0, 1)],
    ] as const) {
      const image = mapAffinePoint(matrix, corner);
      expect(image.x, name).toBeCloseTo(corner.x, 6);
      expect(image.y, name).toBeCloseTo(corner.y, 6);
    }
  });

  it('MOVES the west edge of the parent-space AABB', () => {
    // The point an orientation-blind resize would have held still.
    const s = orientedScope();
    const matrix = resizeScope(s, {
      handle: 'e', delta: dragAlongFrameX(FRAME_DRAG), anchor: 'opposite', coupling: 'free',
    });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_AABB_WEST_MID);
    const moved = Math.hypot(
      image.x - ORIENTED_PAIR_AABB_WEST_MID.x,
      image.y - ORIENTED_PAIR_AABB_WEST_MID.y,
    );
    expect(moved).toBeGreaterThan(1);
  });

  it('leaves members that share the scope orientation UNSHEARED', () => {
    // Members aligned with the frame stay aligned with it under a frame-axis
    // scale. A parent-axis scale would shear every one of them, which is the
    // loudest symptom of measuring in the wrong frame.
    const s = orientedScope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: dragAlongFrameX(FRAME_DRAG), anchor: 'opposite', coupling: 'free',
    }));
    for (const m of ORIENTED_PAIR) {
      const patch = patches.get(m.id)!;
      expect(patch.skew, m.id).toBeCloseTo(0, 9);
      expect(patch.rotation, m.id).toBeCloseTo(ORIENTED_PAIR_ORIENTATION, 9);
      // Growth is along the frame's X only, so each member's own width takes the
      // scale and its height is untouched.
      expect(patch.width, m.id).toBeCloseTo(m.width * FRAME_SCALE, 6);
      expect(patch.height, m.id).toBeCloseTo(m.height, 6);
    }
  });

  it('grows the oriented box by exactly the drag, measured on its own axis', () => {
    const s = orientedScope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: dragAlongFrameX(FRAME_DRAG), anchor: 'opposite', coupling: 'free',
    }));
    const after = scopeFrameBounds({
      ...s,
      members: s.members.map((m) => ({
        id: m.id,
        transform: { ...m.transform, ...patches.get(m.id)! },
      })),
    });
    expect(after.width).toBeCloseTo(ORIENTED_PAIR_FRAME_BOX.width + FRAME_DRAG, 5);
    expect(after.height).toBeCloseTo(ORIENTED_PAIR_FRAME_BOX.height, 5);
    // The anchored edge is where it was, so the box grew eastward only.
    expect(after.x).toBeCloseTo(ORIENTED_PAIR_FRAME_BOX.x, 5);
  });

  it('anchors on the centre of the box it measures — NOT on the rotation pivot', () => {
    // The two gestures no longer share a centre, and this lopsided pair is where
    // that is visible. A resize holds the middle of the box it is resizing: the
    // union measured in the members' own frame, whose edges carry the handles
    // being dragged. A rotation turns about the middle of the AXIS-ALIGNED union,
    // because that is the box the reference tool was measured to draw
    // (see `__goldens__/scopeTransforms.ts`).
    //
    // Whether they SHOULD differ is a real question and an open one — the
    // measurement settled the rotation pivot and the drawn box, not the resize
    // anchor. Pinning the gap is what stops it from being discovered by a user.
    const s = orientedScope();
    const matrix = resizeScope(s, {
      handle: 'e', delta: dragAlongFrameX(FRAME_DRAG), anchor: 'center', coupling: 'free',
    });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_FRAME_CENTRE);
    expect(image.x).toBeCloseTo(ORIENTED_PAIR_FRAME_CENTRE.x, 6);
    expect(image.y).toBeCloseTo(ORIENTED_PAIR_FRAME_CENTRE.y, 6);

    const pivot = scopePivot(s);
    const gap = Math.hypot(pivot.x - ORIENTED_PAIR_FRAME_CENTRE.x, pivot.y - ORIENTED_PAIR_FRAME_CENTRE.y);
    expect(gap).toBeGreaterThan(1);
  });
});

/**
 * Members whose rotations DISAGREE, so the scope reports orientation 0 and one
 * member sits turned inside a frame that is not turned with it.
 *
 * `flat` alone decides the horizontal union, 0..400: a 100×100 box turned by 30°
 * spans 68.30127 either side of its centre, so `turned` lives strictly inside
 * that span (131.7..268.3) and the extent stays a round number to divide by.
 */
const MIXED_WIDTH = 400;
const MIXED: readonly MemberSpec[] = [
  { id: 'flat', x: 0, y: 0, width: MIXED_WIDTH, height: 100, rotation: 0 },
  { id: 'turned', x: 150, y: 0, width: 100, height: 100, rotation: 30 },
];

const mixedScope = (): Scope => ({
  parentId: 'f1',
  members: MIXED.map((m) => ({ id: m.id, transform: { ...m } })),
  parentWorld: IDENTITY_AFFINE,
  bounds: { x: 0, y: 0, width: 0, height: 0 },
  orientation: 0,
});

const DEG = 180 / Math.PI;

/**
 * SHEARING IS THE FEATURE. A member turned relative to its scope comes out of a
 * one-axis stretch as a parallelogram — that is what a stretched selection does
 * in every tool that has one, and it is why the transform model carries `skew`
 * at all. Nothing here guards against it.
 */
describe('resizeScope shears members that are turned relative to the scope', () => {
  it('gives a turned member the parallelogram the stretch implies', () => {
    const s = mixedScope();
    // An east drag of the union's own width doubles it.
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: MIXED_WIDTH, y: 0 }, anchor: 'opposite', coupling: 'free',
    }));

    // Closed form, derived from the two column directions rather than by
    // composing and decomposing again: under diag(2, 1) the member's X axis
    // (cos, sin) tips to atan2(sin, 2cos) and its Y axis (-sin, cos) to
    // 90 + atan2(2sin, cos), and the skew is 90 minus the angle between them.
    const radians = (30 * Math.PI) / 180;
    const sin = Math.sin(radians);
    const cos = Math.cos(radians);
    const expectedSkew =
      DEG * (Math.atan2(sin, 2 * cos) - Math.atan2(2 * sin, cos));

    const turned = patches.get('turned')!;
    expect(expectedSkew).toBeLessThan(-1); // the case is not vacuous
    expect(turned.skew).toBeCloseTo(expectedSkew, 6);
    expect(() => decodeCanonicalSkew(turned.skew)).not.toThrow();

    // Its unturned sibling takes the same matrix and stays a rectangle.
    expect(patches.get('flat')!.skew).toBeCloseTo(0, 9);
    expect(patches.get('flat')!.width).toBeCloseTo(MIXED_WIDTH * 2, 6);
  });
});

/**
 * THE WRITE BOUNDARY IS FAIL-CLOSED. `decodeCanonicalSkew` THROWS on a skew that
 * cannot be persisted rather than clamping it, and both scene write paths funnel
 * through it. Dragging a handle onto the opposite edge is a routine move, and the
 * matrix it asks for is singular: composed onto a turned member it decomposes to
 * a skew of ±90°, which is exactly what that gate rejects. So the factor is kept
 * away from zero here — the only place that knows the drag is a gesture and not
 * a stored value.
 */
describe('resizeScope refuses to hand a singular matrix to the write path', () => {
  it('survives a drag onto the anchor', () => {
    const s = mixedScope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: -MIXED_WIDTH, y: 0 }, anchor: 'opposite', coupling: 'free',
    }));
    for (const [id, patch] of patches) {
      expect(() => decodeCanonicalSkew(patch.skew), id).not.toThrow();
      expect(patch.width, id).toBeGreaterThan(0);
      expect(patch.height, id).toBeGreaterThan(0);
    }
    // Collapsed to the floor, and stated by NAME so retuning it is one edit.
    expect(patches.get('flat')!.width).toBeCloseTo(MIXED_WIDTH * MIN_RESIZE_SCALE, 12);
  });

  it('would throw without the floor — the guard is load-bearing', () => {
    // The same collapse expressed directly. If this passed, the case above would
    // prove nothing.
    const patches = applyScopeTransform(mixedScope(), scaleAffine(0, 1));
    expect(() => decodeCanonicalSkew(patches.get('turned')!.skew)).toThrow();
  });

  it('keeps the sign, so a drag PAST the anchor mirrors instead of stopping', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: -800, y: 0 }, anchor: 'opposite', coupling: 'free',
    }));
    // Factor -1 about the west edge at x=0: the box lands on 0..-400 with the
    // member that was ADJACENT to the anchor still adjacent to it.
    expect(patches.get('a')!.x).toBeCloseTo(-100, 6);
    expect(patches.get('b')!.x).toBeCloseTo(-400, 6);
    expect(patches.get('a')!.width).toBeCloseTo(100, 6);
    expect(patches.get('a')!.flipHorizontal).toBe(true);
    expect(patches.get('b')!.flipHorizontal).toBe(true);
  });

  it('mirrors on the way THROUGH the floor, not once past it', () => {
    // The frame where the drag has crossed the anchor but not yet cleared the
    // floor. A floor that took the magnitude and dropped the sign would leave
    // the selection un-mirrored for that frame and snap it over on the next —
    // a flicker exactly at the crossing, and one the ±1 cases cannot see because
    // their magnitude never reaches the floor.
    const s = scope();
    const justPast = -(s.bounds.width + (s.bounds.width * MIN_RESIZE_SCALE) / 2);
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: justPast, y: 0 }, anchor: 'opposite', coupling: 'free',
    }));
    expect(patches.get('a')!.flipHorizontal).toBe(true);
    expect(patches.get('a')!.width).toBeCloseTo(100 * MIN_RESIZE_SCALE, 12);
  });

  it('leaves an axis with no extent alone rather than inventing one', () => {
    // Members on one horizontal line: there is no height to grow from, so the
    // ratio is undefined and the axis is left at 1 — the same answer the
    // single-element path gives a degenerate start box.
    const flat: Scope = {
      parentId: 'f1',
      members: [
        { id: 'a', transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0 } },
        { id: 'b', transform: { x: 300, y: 0, width: 100, height: 0, rotation: 0 } },
      ],
      parentWorld: IDENTITY_AFFINE,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      orientation: 0,
    };
    const patches = applyScopeTransform(flat, resizeScope(flat, {
      handle: 's', delta: { x: 0, y: 200 }, anchor: 'opposite', coupling: 'free',
    }));
    expect(patches.get('a')!.height).toBe(0);
    expect(patches.get('a')!.width).toBeCloseTo(100, 6);
    expect(patches.get('a')!.y).toBeCloseTo(0, 6);
  });
});

describe('resizeScope is a pure read of the snapshot', () => {
  it('reads the members and the orientation and nothing else', () => {
    // `bounds` is the AABB in PARENT space — the wrong box for a turned
    // selection, for the same reason it is the wrong box for the pivot. The ban
    // is enforced rather than described.
    const readable = new Set<PropertyKey>(['members', 'orientation']);
    const guarded = new Proxy(orientedScope(), {
      get(target, property, receiver) {
        if (!readable.has(property)) {
          throw new Error(`resizeScope read scope.${String(property)}`);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    expect(() =>
      resizeScope(guarded, {
        handle: 'se', delta: { x: 10, y: 20 }, anchor: 'opposite', coupling: 'free',
      }),
    ).not.toThrow();
  });

  it('never writes to the scope it is given', () => {
    const s = orientedScope();
    Object.freeze(s);
    Object.freeze(s.members);
    for (const member of s.members) Object.freeze(member.transform);

    expect(() =>
      resizeScope(s, {
        handle: 'nw', delta: { x: -5, y: -7 }, anchor: 'center', coupling: 'uniform',
      }),
    ).not.toThrow();
    expect(s.members[0]!.transform.width).toBe(100);
  });
});
