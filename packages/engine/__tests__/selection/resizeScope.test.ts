import { describe, expect, it } from 'vitest';
import { MIN_RESIZE_SCALE, resizeScope } from '../../src/selection/resizeScope';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import { decodeCanonicalSkew } from '../../src/scene/transformBasisSchema';
import {
  IDENTITY_AFFINE,
  boundsFromPoints,
  concatAffine,
  getRotatedCornersWorld,
  mapAffinePoint,
  mapAffineVector,
  rotationAffine,
  scaleAffine,
  translateAffine,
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
import type { Scope, ScopeSelectionBox } from '../../src/selection/types';

function selectionBox(scope: Scope, rotation = 0): ScopeSelectionBox {
  const toBox = rotationAffine(-rotation);
  const bounds =
    rotation === 0
      ? scope.bounds
      : boundsFromPoints(
          scope.members.flatMap(({ transform }) =>
            getRotatedCornersWorld(
              transform.x,
              transform.y,
              transform.width,
              transform.height,
              transform.rotation,
              transform.skew ?? 0,
            ).map((corner) => mapAffinePoint(toBox, corner)),
          ),
        );
  return {
    width: bounds.width,
    height: bounds.height,
    boxToParent: concatAffine(
      rotationAffine(rotation),
      translateAffine(bounds.x, bounds.y),
    ),
  };
}

const scope = (): Scope => ({
  parentId: 'f1',
  members: [
    {
      id: 'a',
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    },
    {
      id: 'b',
      transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
    },
  ],
  carried: [],
  parentWorld: IDENTITY_AFFINE,
  bounds: { x: 0, y: 0, width: 400, height: 100 },
  orientation: 0,
});

/** Every case here is a multi-element selection, whose box is axis-aligned. */
const AXIS_ALIGNED = 0;

describe('resizeScope projects the authored box onto each drag constraint', () => {
  it('moves around the opposite edge or centre and keeps an independent horizontal or vertical uniform drag', () => {
    const selection = scope();
    const box = selectionBox(selection, AXIS_ALIGNED);
    const project = (input: Omit<Parameters<typeof resizeScope>[0], 'box'>) =>
      applyScopeTransform(selection, resizeScope({ ...input, box }));

    const eastDrag = {
      handle: 'e',
      delta: { x: 400, y: 0 },
      anchor: 'opposite',
      coupling: 'free',
      box,
    } as const;
    const fixedMatrix = resizeScope(eastDrag);
    // The gesture layer translates keys into the explicit geometry choices.
    for (const modifiers of [
      { shift: true, alt: false },
      { shift: false, alt: true },
      { shift: true, alt: true },
    ]) {
      const withKeys = { ...eastDrag, ...modifiers };
      expect(resizeScope(withKeys), JSON.stringify(modifiers)).toEqual(
        fixedMatrix,
      );
    }
    expect(resizeScope({ ...eastDrag, anchor: 'center' })).toMatchObject({
      a: 3,
      d: 1,
      tx: -400,
      ty: 0,
    });
    expect(resizeScope({ ...eastDrag, coupling: 'uniform' })).toMatchObject({
      a: 2,
      d: 2,
      tx: 0,
      ty: -50,
    });

    const fixed = applyScopeTransform(selection, fixedMatrix);
    // Box 400 -> 800, a doubling in the horizontal including the member gap.
    expect(fixed.get('a')!.x).toBeCloseTo(0, 6);
    expect(fixed.get('a')!.width).toBeCloseTo(200, 6);
    expect(fixed.get('b')!.x).toBeCloseTo(600, 6);
    expect(fixed.get('a')!.height).toBeCloseTo(100, 6);

    const centred = project({
      handle: 'e',
      delta: { x: 200, y: 0 },
      anchor: 'center',
      coupling: 'free',
    });
    // Same 800px final box, growing around x=200.
    expect(centred.get('a')!.x).toBeCloseTo(-200, 6);

    const horizontal = project({
      handle: 'se',
      delta: { x: 400, y: 0 },
      anchor: 'opposite',
      coupling: 'uniform',
    });
    expect(horizontal.get('a')!.width).toBeCloseTo((100 * 33) / 17, 6);
    expect(horizontal.get('a')!.height).toBeCloseTo((100 * 33) / 17, 6);

    const vertical = project({
      handle: 'se',
      delta: { x: 0, y: 100 },
      anchor: 'opposite',
      coupling: 'uniform',
    });
    // Closest point to (400, 200) on the 4:1 diagonal. No dead vertical axis.
    expect(vertical.get('a')!.width).toBeCloseTo((100 * 18) / 17, 6);
    expect(vertical.get('a')!.height).toBeCloseTo((100 * 18) / 17, 6);
    expect(vertical.get('b')!.x).toBeCloseTo((300 * 18) / 17, 6);
  });

  it('places an asymmetric corner at the closest point with the original ratio', () => {
    const box = {
      width: 300,
      height: 80,
      boxToParent: translateAffine(1500, 2250),
    };
    const matrix = resizeScope({
      handle: 'se',
      delta: { x: 60, y: 40 },
      anchor: 'opposite',
      coupling: 'uniform',
      box,
    });
    const anchor = mapAffinePoint(matrix, { x: 1500, y: 2250 });
    const corner = mapAffinePoint(matrix, { x: 1800, y: 2330 });
    expect(anchor.x).toBeCloseTo(1500, 9);
    expect(anchor.y).toBeCloseTo(2250, 9);
    expect((corner.x - anchor.x) / (corner.y - anchor.y)).toBeCloseTo(
      300 / 80,
      9,
    );
    // The residual to the unconstrained pointer is perpendicular to the diagonal.
    expect((1860 - corner.x) * 300 + (2370 - corner.y) * 80).toBeCloseTo(0, 8);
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
  {
    handle: 'e',
    corners: [
      [0, 0],
      [0, 1],
    ],
  },
  {
    handle: 'w',
    corners: [
      [1, 0],
      [1, 1],
    ],
  },
  {
    handle: 'n',
    corners: [
      [0, 1],
      [1, 1],
    ],
  },
  {
    handle: 's',
    corners: [
      [0, 0],
      [1, 0],
    ],
  },
  { handle: 'ne', corners: [[0, 1]] },
  { handle: 'nw', corners: [[1, 1]] },
  { handle: 'se', corners: [[0, 0]] },
  { handle: 'sw', corners: [[1, 0]] },
];

describe('resizeScope anchors the far side of whichever handle is dragged', () => {
  it('holds the independent expected corners for all eight handles and still moves the box', () => {
    const selection = scope();
    const box = selectionBox(selection, AXIS_ALIGNED);
    for (const { handle, corners } of HELD_STILL) {
      // Neither axis gets a free pass from a drag component equal to zero.
      const matrix = resizeScope({
        handle,
        delta: { x: 37, y: 53 },
        anchor: 'opposite',
        coupling: 'free',
        box,
      });
      for (const [u, v] of corners) {
        const corner = {
          x: selection.bounds.x + u * selection.bounds.width,
          y: selection.bounds.y + v * selection.bounds.height,
        };
        const image = mapAffinePoint(matrix, corner);
        expect
          .soft(image.x, `${handle} (${u}, ${v}) x`)
          .toBeCloseTo(corner.x, 9);
        expect
          .soft(image.y, `${handle} (${u}, ${v}) y`)
          .toBeCloseTo(corner.y, 9);
      }
      expect.soft(matrix, handle).not.toEqual(IDENTITY_AFFINE);
    }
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
  it('resizes the parent-space AABB around its west edge and shears members', () => {
    const s = orientedScope();
    const matrix = resizeScope({
      handle: 'e',
      delta: { x: AABB_DRAG, y: 0 },
      anchor: 'opposite',
      coupling: 'free',
      box: selectionBox(s, AXIS_ALIGNED),
    });
    // Both ends AND the midpoint, not just one point: a rotation about the
    // edge's midpoint would fix a single point too.
    for (const [name, point] of [
      ['north-west', { x: ORIENTED_PAIR_AABB.x, y: ORIENTED_PAIR_AABB.y }],
      [
        'south-west',
        {
          x: ORIENTED_PAIR_AABB.x,
          y: ORIENTED_PAIR_AABB.y + ORIENTED_PAIR_AABB.height,
        },
      ],
      ['west-mid', ORIENTED_PAIR_AABB_WEST_MID],
    ] as const) {
      const image = mapAffinePoint(matrix, point);
      expect(image.x, name).toBeCloseTo(point.x, 6);
      expect(image.y, name).toBeCloseTo(point.y, 6);
    }

    const east = mapAffinePoint(matrix, {
      x: ORIENTED_PAIR_AABB.x + ORIENTED_PAIR_AABB.width,
      y: ORIENTED_PAIR_AABB.y,
    });
    expect(east.x).toBeCloseTo(
      ORIENTED_PAIR_AABB.x + ORIENTED_PAIR_AABB.width + AABB_DRAG,
      6,
    );
    expect(east.y).toBeCloseTo(ORIENTED_PAIR_AABB.y, 6);

    const patches = applyScopeTransform(s, matrix);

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

  it('anchors on the parent-space centre used for the rotation pivot', () => {
    // The two gestures now measure one box. A resize with the centre anchored
    // holds the middle of the box it is resizing still. A rotation session
    // publishes that same centre as its explicit pivot.
    const s = orientedScope();
    const matrix = resizeScope({
      handle: 'e',
      delta: { x: AABB_DRAG, y: 0 },
      anchor: 'center',
      coupling: 'free',
      box: selectionBox(s, AXIS_ALIGNED),
    });
    const image = mapAffinePoint(matrix, ORIENTED_PAIR_AABB_CENTRE);
    expect(image.x).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.x, 6);
    expect(image.y).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.y, 6);

    // The members' shared frame has a different centre that must move.
    const sharedFrameImage = mapAffinePoint(matrix, ORIENTED_PAIR_FRAME_CENTRE);
    const moved = Math.hypot(
      sharedFrameImage.x - ORIENTED_PAIR_FRAME_CENTRE.x,
      sharedFrameImage.y - ORIENTED_PAIR_FRAME_CENTRE.y,
    );
    expect(moved).toBeGreaterThan(1);
  });
});

/**
 * A LONE ELEMENT'S SELECTION BOX IS DRAWN TURNED WITH IT, so its handles ride
 * its own edges and `handle: 'e'` means the element's own east side. The test
 * supplies that published frame explicitly; here it is exercised directly.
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
const LONE: MemberSpec = {
  id: 'solo',
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: LONE_DEG,
};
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
    bounds: { x: -18.30127, y: -18.30127, width: 136.60254, height: 136.60254 },
    orientation: LONE_DEG,
  };
}

/** A drag of `along` units along the element's OWN X axis, in parent space. */
const alongLoneX = (along: number) =>
  mapAffineVector(rotationAffine(LONE_DEG), { x: along, y: 0 });

describe('resizeScope measures a lone element in its own frame', () => {
  it('anchors its own west edge while growing along its axis without shear', () => {
    const s = loneScope();
    const matrix = resizeScope({
      handle: 'e',
      delta: alongLoneX(100),
      anchor: 'opposite',
      coupling: 'free',
      box: selectionBox(s, LONE_DEG),
    });
    const patches = applyScopeTransform(s, matrix);
    const patch = patches.get('solo')!;
    expect(patch.width).toBeCloseTo(200, 6);
    expect(patch.height).toBeCloseTo(100, 6);
    expect(patch.skew).toBeCloseTo(0, 9);
    expect(patch.rotation).toBeCloseTo(LONE_DEG, 9);
    // Centre = west-mid + 100·(cos30, sin30) = (93.301270, 75); the box origin
    // is that centre less half the NEW size.
    expect(patch.x).toBeCloseTo(93.30127 - 100, 6);
    expect(patch.y).toBeCloseTo(75 - 50, 6);

    const held = mapAffinePoint(matrix, LONE_WEST_MID);
    expect(held.x).toBeCloseTo(LONE_WEST_MID.x, 6);
    expect(held.y).toBeCloseTo(LONE_WEST_MID.y, 6);

    // The AABB's west edge is a different point, and it MOVES — so the two
    // frames cannot both be passing this.
    const aabbWestMid = { x: s.bounds.x, y: s.bounds.y + s.bounds.height / 2 };
    const image = mapAffinePoint(matrix, aabbWestMid);
    expect(
      Math.hypot(image.x - aabbWestMid.x, image.y - aabbWestMid.y),
    ).toBeGreaterThan(1);
  });

  it('MIRRORS when dragged past its own anchor, exactly as a multi-selection does', () => {
    const s = loneScope();
    const patches = applyScopeTransform(
      s,
      resizeScope({
        handle: 'e',
        delta: alongLoneX(-200),
        anchor: 'opposite',
        coupling: 'free',
        box: selectionBox(s, LONE_DEG),
      }),
    );
    const patch = patches.get('solo')!;
    expect(patch.flipHorizontal).toBe(true);
    expect(patch.width).toBeCloseTo(100, 6);
    expect(patch.skew).toBeCloseTo(0, 9);
    expect(patch.rotation).toBeCloseTo(LONE_DEG, 9);
    // Centre = west-mid − 50·(cos30, sin30) = (−36.602540, 0).
    expect(patch.x).toBeCloseTo(-36.60254 - 50, 6);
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
    const patches = applyScopeTransform(
      s,
      resizeScope({
        handle: 'e',
        delta: { x: MIXED_WIDTH, y: 0 },
        anchor: 'opposite',
        coupling: 'free',
        box: selectionBox(s, AXIS_ALIGNED),
      }),
    );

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
  it('keeps anchor collapse persistable and proves the unguarded collapse would throw', () => {
    const s = mixedScope();
    const patches = applyScopeTransform(
      s,
      resizeScope({
        handle: 'e',
        delta: { x: -MIXED_WIDTH, y: 0 },
        anchor: 'opposite',
        coupling: 'free',
        box: selectionBox(s, AXIS_ALIGNED),
      }),
    );
    for (const [id, patch] of patches) {
      expect(() => decodeCanonicalSkew(patch.skew), id).not.toThrow();
      expect(patch.width, id).toBeGreaterThan(0);
      expect(patch.height, id).toBeGreaterThan(0);
    }
    // Collapsed to the floor, and stated by NAME so retuning it is one edit.
    expect(patches.get('flat')!.width).toBeCloseTo(
      MIXED_WIDTH * MIN_RESIZE_SCALE,
      12,
    );

    // The same collapse without the drag solver must still fail at the write gate.
    const unguarded = applyScopeTransform(s, scaleAffine(0, 1));
    expect(() => decodeCanonicalSkew(unguarded.get('turned')!.skew)).toThrow();
  });

  it('keeps the sign, so a drag PAST the anchor mirrors instead of stopping', () => {
    const s = scope();
    const patches = applyScopeTransform(
      s,
      resizeScope({
        handle: 'e',
        delta: { x: -800, y: 0 },
        anchor: 'opposite',
        coupling: 'free',
        box: selectionBox(s, AXIS_ALIGNED),
      }),
    );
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
    const justPast = -(
      s.bounds.width +
      (s.bounds.width * MIN_RESIZE_SCALE) / 2
    );
    const patches = applyScopeTransform(
      s,
      resizeScope({
        handle: 'e',
        delta: { x: justPast, y: 0 },
        anchor: 'opposite',
        coupling: 'free',
        box: selectionBox(s, AXIS_ALIGNED),
      }),
    );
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
        {
          id: 'a',
          transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0 },
        },
        {
          id: 'b',
          transform: { x: 300, y: 0, width: 100, height: 0, rotation: 0 },
        },
      ],
      carried: [],
      parentWorld: IDENTITY_AFFINE,
      bounds: { x: 0, y: 0, width: 400, height: 0 },
      orientation: 0,
    };
    const patches = applyScopeTransform(
      flat,
      resizeScope({
        handle: 's',
        delta: { x: 0, y: 200 },
        anchor: 'opposite',
        coupling: 'free',
        box: selectionBox(flat, AXIS_ALIGNED),
      }),
    );
    expect(patches.get('a')!.height).toBe(0);
    expect(patches.get('a')!.width).toBeCloseTo(100, 6);
    expect(patches.get('a')!.y).toBeCloseTo(0, 6);
  });
});
