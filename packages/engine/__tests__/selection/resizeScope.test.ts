import { describe, expect, it } from 'vitest';
import { MIN_RESIZE_SCALE, resizeScope } from '../../src/selection/resizeScope';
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
  ORIENTED_PAIR_ORIENTATION,
  ORIENTED_PAIR_AABB,
  ORIENTED_PAIR_AABB_CENTRE,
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
  carried: [],
  parentWorld: IDENTITY_AFFINE,
  bounds: { x: 0, y: 0, width: 400, height: 100 },
  orientation: 0,
});

/** Every case here is a multi-element selection, whose box is axis-aligned. */
const AXIS_ALIGNED = 0;

describe('resizeScope', () => {
  it('scales members and the gap between them', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: 400, y: 0 }, anchor: 'opposite', coupling: 'free',
      boxDeg: AXIS_ALIGNED,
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
      boxDeg: AXIS_ALIGNED,
    }));
    expect(patches.get('a')!.x).toBeCloseTo(0, 6);
  });

  it('anchors the centre when asked, growing both ways', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: 200, y: 0 }, anchor: 'center', coupling: 'free',
      boxDeg: AXIS_ALIGNED,
    }));
    // Bbox 400 -> 800 about the centre x=200: the left edge goes from 0 to -200.
    expect(patches.get('a')!.x).toBeCloseTo(-200, 6);
  });

  it('applies one scale to both axes when coupling is uniform', () => {
    const s = scope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'se', delta: { x: 400, y: 0 }, anchor: 'opposite', coupling: 'uniform',
      boxDeg: AXIS_ALIGNED,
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
      boxDeg: AXIS_ALIGNED,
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
      boxDeg: AXIS_ALIGNED,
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
 * would publish. Two members sharing a 30° rotation, deliberately lopsided.
 */
function orientedScope(members: readonly MemberSpec[] = ORIENTED_PAIR): Scope {
  return {
    parentId: 'f1',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    bounds: ORIENTED_PAIR_AABB,
    orientation: ORIENTED_PAIR_ORIENTATION,
  };
}

const DEG = 180 / Math.PI;
const AABB_DRAG = 100;
/** Hand-derived from the frozen AABB width, not read back off the code. */
const AABB_SCALE =
  (ORIENTED_PAIR_AABB.width + AABB_DRAG) / ORIENTED_PAIR_AABB.width;

/**
 * THE SUBSTANCE OF THE GESTURE FOR A MULTI-ELEMENT SELECTION. Every case above
 * sits at orientation 0, where a shared-rotation frame and the parent frame
 * coincide, so an implementation measuring in either would pass the lot. This
 * pair shares a 30° rotation and is lopsided, which is exactly where the two
 * candidate boxes come apart — and the reference tool was measured to draw, and
 * to resize from, the AXIS-ALIGNED one (see `__goldens__/scopeTransforms.ts`).
 */
describe('resizeScope measures a multi-element selection in the parent frame', () => {
  it('holds the whole anchored WEST EDGE of the parent-space AABB still', () => {
    const s = orientedScope();
    const matrix = resizeScope(s, {
      handle: 'e', delta: { x: AABB_DRAG, y: 0 }, anchor: 'opposite', coupling: 'free',
      boxDeg: AXIS_ALIGNED,
    });
    // Both ends AND the midpoint, not just one point: a rotation about the
    // edge's midpoint would fix a single point too.
    for (const [name, point] of [
      ['north-west', { x: ORIENTED_PAIR_AABB.x, y: ORIENTED_PAIR_AABB.y }],
      ['south-west', {
        x: ORIENTED_PAIR_AABB.x,
        y: ORIENTED_PAIR_AABB.y + ORIENTED_PAIR_AABB.height,
      }],
      ['west-mid', ORIENTED_PAIR_AABB_WEST_MID],
    ] as const) {
      const image = mapAffinePoint(matrix, point);
      expect(image.x, name).toBeCloseTo(point.x, 6);
      expect(image.y, name).toBeCloseTo(point.y, 6);
    }
  });

  it('grows the parent-space AABB by exactly the drag', () => {
    // An axis-aligned scale maps an axis-aligned box onto an axis-aligned box,
    // so the image of the union's corners IS the new union — no second
    // measurement of the members needed to state where the box ended up.
    const s = orientedScope();
    const matrix = resizeScope(s, {
      handle: 'e', delta: { x: AABB_DRAG, y: 0 }, anchor: 'opposite', coupling: 'free',
      boxDeg: AXIS_ALIGNED,
    });
    const east = mapAffinePoint(matrix, {
      x: ORIENTED_PAIR_AABB.x + ORIENTED_PAIR_AABB.width,
      y: ORIENTED_PAIR_AABB.y,
    });
    expect(east.x).toBeCloseTo(
      ORIENTED_PAIR_AABB.x + ORIENTED_PAIR_AABB.width + AABB_DRAG,
      6,
    );
    expect(east.y).toBeCloseTo(ORIENTED_PAIR_AABB.y, 6);
  });

  it('SHEARS members that share a rotation — the measured behaviour', () => {
    // Stretching along the parent's axes turns a member sitting at 30° inside
    // the selection into a parallelogram. A resize measured in the members'
    // shared frame would leave every one of them a rectangle, which is the
    // loudest way to tell the two apart.
    const s = orientedScope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: { x: AABB_DRAG, y: 0 }, anchor: 'opposite', coupling: 'free',
      boxDeg: AXIS_ALIGNED,
    }));

    // Closed form, derived from the two column directions rather than by
    // composing and decomposing again: under diag(f, 1) a member's X axis
    // (cos, sin) tips to atan2(sin, f·cos) and the angle between the axes
    // shrinks by atan2(f·sin, cos) − that tip.
    const radians = (ORIENTED_PAIR_ORIENTATION * Math.PI) / 180;
    const sin = Math.sin(radians);
    const cos = Math.cos(radians);
    const expectedSkew =
      DEG *
      (Math.atan2(sin, AABB_SCALE * cos) - Math.atan2(AABB_SCALE * sin, cos));
    expect(expectedSkew).toBeLessThan(-1); // the case is not vacuous

    for (const m of ORIENTED_PAIR) {
      const patch = patches.get(m.id)!;
      expect(patch.skew, m.id).toBeCloseTo(expectedSkew, 6);
      expect(() => decodeCanonicalSkew(patch.skew), m.id).not.toThrow();
      // Both side lengths take a share of the stretch, because neither of the
      // member's own axes is aligned with the axis being stretched.
      expect(patch.width, m.id).toBeCloseTo(
        m.width * Math.hypot(AABB_SCALE * cos, sin),
        6,
      );
      expect(patch.height, m.id).toBeCloseTo(
        m.height * Math.hypot(AABB_SCALE * sin, cos),
        6,
      );
    }
  });

  it('anchors on the SAME centre a rotation pivots about', () => {
    // The two gestures now measure one box. A resize with the centre anchored
    // holds the middle of the box it is resizing still; a rotation turns about
    // `scopePivot`. Both are the centre of the axis-aligned union, so they agree
    // by construction rather than by two derivations happening to match.
    const s = orientedScope();
    const matrix = resizeScope(s, {
      handle: 'e', delta: { x: AABB_DRAG, y: 0 }, anchor: 'center', coupling: 'free',
      boxDeg: AXIS_ALIGNED,
    });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_AABB_CENTRE);
    expect(image.x).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.x, 6);
    expect(image.y).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.y, 6);

    const pivot = scopePivot(s);
    expect(pivot.x).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.x, 6);
    expect(pivot.y).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.y, 6);
  });

  it('does NOT anchor on the centre of the members shared frame', () => {
    // The rejected candidate, named so the rejection is provable. It sits ~43
    // units away on this fixture.
    const s = orientedScope();
    const matrix = resizeScope(s, {
      handle: 'e', delta: { x: AABB_DRAG, y: 0 }, anchor: 'center', coupling: 'free',
      boxDeg: AXIS_ALIGNED,
    });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_FRAME_CENTRE);
    const moved = Math.hypot(
      image.x - ORIENTED_PAIR_FRAME_CENTRE.x,
      image.y - ORIENTED_PAIR_FRAME_CENTRE.y,
    );
    expect(moved).toBeGreaterThan(1);
  });
});

/**
 * A LONE ELEMENT'S SELECTION BOX IS DRAWN TURNED WITH IT, so its handles ride
 * its own edges and `handle: 'e'` means the element's own east side. The gesture
 * layer hands that angle over as `boxDeg`; here it is exercised directly.
 *
 * Hand-derived geometry for the fixture below (a 100×100 square at 30°, origin
 * at the parent origin):
 *
 *     centre (50, 50) → in the box frame R(−30)·(50, 50) = (25√3 + 25, 25√3 − 25)
 *                                                        = (68.301270, 18.301270)
 *     box in that frame: x ∈ [18.301270, 118.301270], y ∈ [−31.698730, 68.301270]
 *     west-edge midpoint, in the frame  (25(√3 − 1), 25(√3 − 1))
 *                         back in parent R(+30)·(t, t) = (50 − 25√3, 25)
 *                                                      = (6.698730, 25)
 */
const LONE_DEG = 30;
const LONE: MemberSpec = { id: 'solo', x: 0, y: 0, width: 100, height: 100, rotation: LONE_DEG };
/** The point the east handle holds still: the element's OWN west-edge midpoint. */
const LONE_WEST_MID = { x: 50 - 25 * Math.sqrt(3), y: 25 } as const;

function loneScope(): Scope {
  return {
    parentId: 'f1',
    members: [{ id: LONE.id, transform: { ...LONE } }],
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    // The AABB production would publish for a lone turned square: ±(50cos30 +
    // 50sin30) = ±68.301270 about its centre.
    bounds: { x: -18.301270, y: -18.301270, width: 136.602540, height: 136.602540 },
    orientation: LONE_DEG,
  };
}

/** A drag of `along` units along the element's OWN X axis, in parent space. */
const alongLoneX = (along: number) =>
  mapAffineVector(rotationAffine(LONE_DEG), { x: along, y: 0 });

describe('resizeScope measures a lone element in its own frame', () => {
  it('grows it along its own axis, leaving it a rectangle', () => {
    const s = loneScope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: alongLoneX(100), anchor: 'opposite', coupling: 'free',
      boxDeg: LONE_DEG,
    }));
    const patch = patches.get('solo')!;
    expect(patch.width).toBeCloseTo(200, 6);
    expect(patch.height).toBeCloseTo(100, 6);
    expect(patch.skew).toBeCloseTo(0, 9);
    expect(patch.rotation).toBeCloseTo(LONE_DEG, 9);
    // Centre = west-mid + 100·(cos30, sin30) = (93.301270, 75); the box origin
    // is that centre less half the NEW size.
    expect(patch.x).toBeCloseTo(93.301270 - 100, 6);
    expect(patch.y).toBeCloseTo(75 - 50, 6);
  });

  it('holds its own west-edge midpoint still, not the AABB west edge', () => {
    const s = loneScope();
    const matrix = resizeScope(s, {
      handle: 'e', delta: alongLoneX(100), anchor: 'opposite', coupling: 'free',
      boxDeg: LONE_DEG,
    });
    const held = mapAffinePoint(matrix, LONE_WEST_MID);
    expect(held.x).toBeCloseTo(LONE_WEST_MID.x, 6);
    expect(held.y).toBeCloseTo(LONE_WEST_MID.y, 6);

    // The AABB's west edge is a different point, and it MOVES — so the two
    // frames cannot both be passing this.
    const aabbWestMid = { x: s.bounds.x, y: s.bounds.y + s.bounds.height / 2 };
    const image = mapAffinePoint(matrix, aabbWestMid);
    expect(Math.hypot(image.x - aabbWestMid.x, image.y - aabbWestMid.y)).toBeGreaterThan(1);
  });

  it('MIRRORS when dragged past its own anchor, exactly as a multi-selection does', () => {
    const s = loneScope();
    const patches = applyScopeTransform(s, resizeScope(s, {
      handle: 'e', delta: alongLoneX(-200), anchor: 'opposite', coupling: 'free',
      boxDeg: LONE_DEG,
    }));
    const patch = patches.get('solo')!;
    expect(patch.flipHorizontal).toBe(true);
    expect(patch.width).toBeCloseTo(100, 6);
    expect(patch.skew).toBeCloseTo(0, 9);
    expect(patch.rotation).toBeCloseTo(LONE_DEG, 9);
    // Centre = west-mid − 50·(cos30, sin30) = (−36.602540, 0).
    expect(patch.x).toBeCloseTo(-36.602540 - 50, 6);
    expect(patch.y).toBeCloseTo(0 - 50, 6);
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
  carried: [],
  parentWorld: IDENTITY_AFFINE,
  // Hand-derived: `flat` spans 0..400 horizontally and 0..100 vertically;
  // `turned` is centred at (200, 50) and spans ±68.30127 on both axes, so the
  // union is 0..400 by −18.30127..118.30127.
  bounds: { x: 0, y: -18.30127, width: MIXED_WIDTH, height: 136.60254 },
  orientation: 0,
});

const RAD = 180 / Math.PI;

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
      boxDeg: AXIS_ALIGNED,
    }));

    // Closed form, derived from the two column directions rather than by
    // composing and decomposing again: under diag(2, 1) the member's X axis
    // (cos, sin) tips to atan2(sin, 2cos) and its Y axis (-sin, cos) to
    // 90 + atan2(2sin, cos), and the skew is 90 minus the angle between them.
    const radians = (30 * Math.PI) / 180;
    const sin = Math.sin(radians);
    const cos = Math.cos(radians);
    const expectedSkew =
      RAD * (Math.atan2(sin, 2 * cos) - Math.atan2(2 * sin, cos));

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
      boxDeg: AXIS_ALIGNED,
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
      boxDeg: AXIS_ALIGNED,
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
      boxDeg: AXIS_ALIGNED,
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
      carried: [],
      parentWorld: IDENTITY_AFFINE,
      bounds: { x: 0, y: 0, width: 400, height: 0 },
      orientation: 0,
    };
    const patches = applyScopeTransform(flat, resizeScope(flat, {
      handle: 's', delta: { x: 0, y: 200 }, anchor: 'opposite', coupling: 'free',
      boxDeg: AXIS_ALIGNED,
    }));
    expect(patches.get('a')!.height).toBe(0);
    expect(patches.get('a')!.width).toBeCloseTo(100, 6);
    expect(patches.get('a')!.y).toBeCloseTo(0, 6);
  });
});

describe('resizeScope is a pure read of the snapshot', () => {
  it('reads the published bounds and nothing else when the box is axis-aligned', () => {
    // The union `resolveScopes` measured is the box the handles ride. Measuring
    // it a SECOND time from `members` is the mistake this ban exists to catch:
    // the two would agree on an unrotated corpus and come apart on a skewed or
    // mirrored one. Enforced rather than described.
    const readable = new Set<PropertyKey>(['bounds']);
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
        boxDeg: AXIS_ALIGNED,
      }),
    ).not.toThrow();
  });

  it('reads the members and nothing else when the box is turned', () => {
    // There is no published box in a turned frame — `bounds` is the AABB, which
    // is a different box — so this is the one case that must measure, and it
    // must measure from the members rather than from the AABB it cannot use.
    const readable = new Set<PropertyKey>(['members']);
    const guarded = new Proxy(loneScope(), {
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
        boxDeg: LONE_DEG,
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
        boxDeg: AXIS_ALIGNED,
      }),
    ).not.toThrow();
    expect(s.members[0]!.transform.width).toBe(100);
  });
});
