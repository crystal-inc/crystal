import { describe, expect, it } from 'vitest';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import {
  concatAffine,
  getRotatedCornersWorld,
  mapAffinePoint,
  rotationAffine,
  transformAffine,
  IDENTITY_AFFINE,
  type Affine2D,
  type Point,
} from '../../src/geometry';
import type { Scope } from '../../src/selection/types';
import type { TransformComponent } from '../../src/nodes/types';

/** A member's transform plus the id it is filed under. */
interface MemberSpec extends TransformComponent {
  readonly id: string;
}

/** A carried member's transform plus the id it is filed under and the member
 *  whose interior it sits in. */
interface CarriedSpec extends MemberSpec {
  readonly containerId: string;
}

/**
 * A scope carrying nothing but its members.
 *
 * `bounds`, `orientation`, `parentId` and `parentWorld` are deliberately filled
 * with placeholders: `applyScopeTransform` consumes the members, the carried
 * subtree and the matrix and nothing else, which the proxy test at the bottom of
 * this file states outright.
 */
function scopeWith(
  members: readonly MemberSpec[],
  carried: readonly CarriedSpec[] = [],
): Scope {
  return {
    parentId: 'f1',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    carried: carried.map((m) => ({
      id: m.id,
      containerId: m.containerId,
      transform: { ...m },
    })),
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation: 0,
  };
}

describe('applyScopeTransform', () => {
  it('preserves the positioned member under identity and emits every selected key in order', () => {
    const scope = scopeWith([
      { id: 'a', x: 10, y: 20, width: 100, height: 50, rotation: 0 },
      { id: 'b', x: 50, y: 0, width: 10, height: 10, rotation: 0 },
    ]);
    const patches = applyScopeTransform(scope, IDENTITY_AFFINE);
    expect([...patches.keys()]).toEqual(['a', 'b']);
    const patch = patches.get('a')!;
    expect(patch.x).toBeCloseTo(10, 9);
    expect(patch.y).toBeCloseTo(20, 9);
    expect(patch.width).toBeCloseTo(100, 9);
    expect(patch.height).toBeCloseTo(50, 9);
    expect(patch.rotation).toBeCloseTo(0, 9);
  });

  it('represents scaling, reflection and shear with editable box fields', () => {
    const scope = scopeWith([
      { id: 'a', x: 0, y: 0, width: 100, height: 50, rotation: 0 },
    ]);
    const identity = applyScopeTransform(scope, IDENTITY_AFFINE).get('a')!;
    expect(identity.flipHorizontal).toBe(false);

    const scaleX2 = { a: 2, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const scaled = applyScopeTransform(scope, scaleX2).get('a')!;
    expect(scaled.width).toBeCloseTo(200, 9);
    expect(scaled.height).toBeCloseTo(50, 9);
    expect(scaled).not.toHaveProperty('scaleX');
    expect(scaled).not.toHaveProperty('scaleY');

    const mirrorX = { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const mirrored = applyScopeTransform(scope, mirrorX).get('a')!;
    expect(mirrored.width).toBeGreaterThan(0);
    expect(mirrored.height).toBeGreaterThan(0);
    expect(mirrored.flipHorizontal).toBe(true);

    // The X side remains 100 and the Y side is lengthened by √2.
    // The centre (50, 25) moves to (75, 25).
    const shear: Affine2D = { a: 1, b: 0, c: 1, d: 1, tx: 0, ty: 0 };
    const sheared = applyScopeTransform(scope, shear).get('a')!;
    expect(sheared.skew).toBeCloseTo(45, 9);
    expect(sheared.rotation).toBeCloseTo(0, 9);
    expect(sheared.width).toBeCloseTo(100, 9);
    expect(sheared.height).toBeCloseTo(50 * Math.SQRT2, 9);
    expect(sheared.x).toBeCloseTo(25, 9);
    expect(sheared.y).toBeCloseTo(25 - 25 * Math.SQRT2, 9);
  });
});

/** Assert every field the model can hold is present, then read the patch as the
 *  complete box it describes. */
function boxOf(patch: Partial<TransformComponent>): TransformComponent {
  const fields = [
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'skew',
    'flipHorizontal',
  ] as const;
  for (const field of fields) {
    // A patch is MERGED onto the node's existing transform, so a field the
    // result does not mention keeps whatever was there before. Omitting `skew`
    // or `flipHorizontal` therefore leaves a stale shear or reflection behind.
    expect(Object.hasOwn(patch, field), `the patch omits '${field}'`).toBe(
      true,
    );
  }
  return patch as TransformComponent;
}

/**
 * The parallelogram a transform describes, as an unordered set of four points.
 *
 * `flipHorizontal` is deliberately not passed to `getRotatedCornersWorld`: the
 * reflection is about the box's own centre, so it PERMUTES the corners without
 * moving any of them and the set is identical either way. Mirroring is
 * therefore checked by its own cases below, never by this one.
 */
function boxCorners(t: TransformComponent): Point[] {
  return getRotatedCornersWorld(
    t.x,
    t.y,
    t.width,
    t.height,
    t.rotation,
    t.skew ?? 0,
  );
}

/** Where `matrix` sends a member's own four corners — computed independently of
 *  how `applyScopeTransform` decomposes anything. */
function mappedCorners(matrix: Affine2D, t: TransformComponent): Point[] {
  const composed = concatAffine(matrix, transformAffine(t));
  const local: Point[] = [
    { x: 0, y: 0 },
    { x: t.width, y: 0 },
    { x: t.width, y: t.height },
    { x: 0, y: t.height },
  ];
  return local.map((point) => mapAffinePoint(composed, point));
}

/** Two point SETS match — order-independent, so a permuted corner list passes
 *  and a moved corner does not. */
function expectSamePoints(
  actual: readonly Point[],
  expected: readonly Point[],
  label = 'affine transform',
): void {
  expect(actual, label).toHaveLength(expected.length);
  const unmatched = [...actual];
  for (const want of expected) {
    const at = unmatched.findIndex(
      (p) => Math.hypot(p.x - want.x, p.y - want.y) < 1e-9,
    );
    expect(
      at,
      `${label}: no corner near (${want.x}, ${want.y}) among ${JSON.stringify(unmatched)}`,
    ).toBeGreaterThanOrEqual(0);
    unmatched.splice(at, 1);
  }
}

/**
 * One contract over a corpus: the box the result describes must COVER exactly
 * the parallelogram the matrix sends the member's box to.
 *
 * This is the assertion that makes the general-affine claim testable. It is
 * stated in corners, which the model's fields do not name directly, so it holds
 * the whole result at once — position, both side lengths, rotation and skew —
 * without re-deriving any of them the way the implementation does.
 */
const AFFINE_CASES: ReadonlyArray<{
  readonly name: string;
  readonly matrix: Affine2D;
  readonly member: TransformComponent;
}> = [
  {
    name: 'identity on a rotated member',
    matrix: IDENTITY_AFFINE,
    member: { x: 10, y: 20, width: 100, height: 50, rotation: 37 },
  },
  {
    name: 'a rotation about the origin, member offset from it',
    matrix: rotationAffine(30),
    member: { x: 100, y: 40, width: 80, height: 30, rotation: 20 },
  },
  {
    name: 'a translation',
    matrix: { a: 1, b: 0, c: 0, d: 1, tx: 7, ty: -3 },
    member: { x: 100, y: 40, width: 80, height: 30, rotation: 20 },
  },
  {
    name: 'a non-uniform scale, which shears a rotated member',
    matrix: { a: 2, b: 0, c: 0, d: 0.5, tx: 0, ty: 0 },
    member: { x: 30, y: 60, width: 120, height: 40, rotation: 25 },
  },
  {
    name: 'a shear',
    matrix: { a: 1, b: 0, c: 0.4, d: 1, tx: 0, ty: 0 },
    member: { x: 30, y: 60, width: 120, height: 40, rotation: 0 },
  },
  {
    name: 'a member that is already sheared',
    matrix: rotationAffine(30),
    member: { x: 30, y: 60, width: 120, height: 40, rotation: 15, skew: 25 },
  },
  {
    name: 'a mirroring matrix',
    matrix: { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    member: { x: 30, y: 60, width: 120, height: 40, rotation: 25 },
  },
  {
    name: 'a member that is already mirrored',
    matrix: rotationAffine(30),
    member: {
      x: 30,
      y: 60,
      width: 120,
      height: 40,
      rotation: 25,
      flipHorizontal: true,
    },
  },
  {
    name: 'rotation, scale and translation at once',
    matrix: concatAffine(rotationAffine(30), {
      a: 2,
      b: 0,
      c: 0,
      d: 0.5,
      tx: 10,
      ty: 20,
    }),
    member: { x: 30, y: 60, width: 120, height: 40, rotation: 15, skew: 25 },
  },
];

describe('applyScopeTransform covers the transformed parallelogram', () => {
  it.each(AFFINE_CASES)('$name', ({ matrix, member }) => {
    const scope = scopeWith([{ id: 'a', ...member }]);
    const box = boxOf(applyScopeTransform(scope, matrix).get('a')!);

    expect(box.width).toBeGreaterThanOrEqual(0);
    expect(box.height).toBeGreaterThanOrEqual(0);
    expectSamePoints(boxCorners(box), mappedCorners(matrix, member));

    // At rotation zero a corner-based origin can agree with the centre-based
    // calculation. The positioned 37° identity input exposes the difference.
    if (matrix === IDENTITY_AFFINE) {
      expect(box.x).toBeCloseTo(10, 9);
      expect(box.y).toBeCloseTo(20, 9);
      expect(box.rotation).toBeCloseTo(37, 9);
    }
  });
});

describe('applyScopeTransform composition order', () => {
  /**
   * Hand-computed, so the expectation does not restate the implementation's own
   * composition. The matrix is a quarter turn about the parent's ORIGIN and the
   * member sits 100 to the right of it, with its centre at (105, 5). A quarter
   * turn sends that centre to (-5, 105), so the box origin lands at (-10, 100).
   *
   * Multiplying the other way round — the member's matrix applied to the scope's
   * — would rotate the member's LOCAL centre (5, 5) to (-5, 5) and then offset
   * it by the member's own position, giving (95, 5) and an origin at (90, 0).
   * The two are far apart, which is the point of this case.
   */
  it('applies the scope matrix AFTER the member transform', () => {
    const scope = scopeWith([
      { id: 'a', x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    ]);
    const patch = applyScopeTransform(scope, rotationAffine(90)).get('a')!;
    expect(patch.x).toBeCloseTo(-10, 9);
    expect(patch.y).toBeCloseTo(100, 9);
    expect(patch.rotation).toBeCloseTo(90, 9);
  });
});

describe('applyScopeTransform mirroring', () => {
  const mirrorX: Affine2D = { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

  it('keeps an existing mirror under identity and cancels it under a second mirror', () => {
    // The composed matrix already carries the member's reflection. Toggling
    // the stored flag by the determinant would count it a second time.
    const scope = scopeWith([
      {
        id: 'a',
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        rotation: 0,
        flipHorizontal: true,
      },
    ]);
    const preserved = applyScopeTransform(scope, IDENTITY_AFFINE).get('a')!;
    expect(preserved.flipHorizontal).toBe(true);
    expect(preserved.rotation).toBeCloseTo(0, 9);
    expect(preserved.x).toBeCloseTo(0, 9);
    expect(preserved.y).toBeCloseTo(0, 9);

    const cancelled = applyScopeTransform(scope, mirrorX).get('a')!;
    expect(cancelled.flipHorizontal).toBe(false);
  });
});

/**
 * Where a box's four corners sit in the scope's space, given the chain of boxes
 * it is nested inside, outermost first.
 *
 * This is the scene graph's own nesting rule — a node's coordinates are read in
 * its parent's BOX space — written out here so the expectation does not restate
 * how `applyScopeTransform` composes its frames.
 */
function cornersInScope(
  chain: readonly TransformComponent[],
  box: TransformComponent,
): Point[] {
  let frame = IDENTITY_AFFINE;
  for (const ancestor of chain)
    frame = concatAffine(frame, transformAffine(ancestor));
  const placed = concatAffine(frame, transformAffine(box));
  return [
    { x: 0, y: 0 },
    { x: box.width, y: 0 },
    { x: box.width, y: box.height },
    { x: 0, y: box.height },
  ].map((point) => mapAffinePoint(placed, point));
}

/**
 * A carried member's whole reason to exist, as one law: wherever the matrix
 * sends the container, the subtree goes with it — every carried box lands
 * exactly on the image of the box it started as.
 *
 * THIS IS WHAT A FROZEN FRAME CANNOT DO. Conjugating by the member's own
 * START frame on BOTH sides (`A⁻¹ · M · A`) places a descendant as though its
 * container had not moved, and then the container moves too — so the container's
 * own displacement is counted twice. The two answers agree only when the
 * matrix's fixed point happens to be the container's own origin, which is
 * exactly the corner-anchored drag anybody would test by hand. The Alt cases
 * below hold a different point still and are where the difference shows.
 */
const CARRY_CASES: ReadonlyArray<{
  readonly name: string;
  readonly matrices: readonly { label: string; matrix: Affine2D }[];
  readonly container: TransformComponent;
  readonly carried: readonly TransformComponent[];
}> = [
  {
    name: 'one box and child under origin, centre and outside scale anchors',
    matrices: [
      { label: 'own origin', matrix: scaleAbout({ x: 100, y: 50 }, 2.3, 2.3) },
      {
        label: 'Alt centre',
        matrix: scaleAbout({ x: 100 + 137 / 2, y: 50 + 61 / 2 }, 2.3, 2.3),
      },
      { label: 'outside', matrix: scaleAbout({ x: -420, y: 310 }, 0.4, 1.7) },
    ],
    container: { x: 100, y: 50, width: 137, height: 61, rotation: 0 },
    carried: [{ x: 11, y: 7, width: 40, height: 25, rotation: 0 }],
  },
  {
    name: 'a turned container, whose frame is not the parent frame',
    // 27°, not 45: at 45 the two axes are interchangeable and a sign error
    // lands on the correct answer.
    matrices: [
      { label: 'identity', matrix: IDENTITY_AFFINE },
      { label: 'scale', matrix: scaleAbout({ x: 12, y: -34 }, 1.6, 1.6) },
    ],
    container: { x: 100, y: 50, width: 137, height: 61, rotation: 27 },
    carried: [{ x: 11, y: 7, width: 40, height: 25, rotation: 13 }],
  },
  {
    name: 'a sheared and mirrored container carrying a sheared, mirrored member',
    // With `skew === 0` and `flipHorizontal` unset a conjugation and a plain
    // pre-multiplication produce the same numbers on too many matrices to tell
    // them apart. Both are set here, on both levels.
    matrices: [
      { label: 'scale', matrix: scaleAbout({ x: 12, y: -34 }, 1.6, 1.6) },
    ],
    container: {
      x: 100,
      y: 50,
      width: 137,
      height: 61,
      rotation: 27,
      skew: 19,
      flipHorizontal: true,
    },
    carried: [
      {
        x: 11,
        y: 7,
        width: 40,
        height: 25,
        rotation: 13,
        skew: -21,
        flipHorizontal: true,
      },
    ],
  },
  {
    name: 'a grandchild, whose frame is two boxes deep',
    matrices: [
      {
        label: 'scale',
        matrix: scaleAbout({ x: 100 + 137 / 2, y: 50 + 61 / 2 }, 1.9, 1.9),
      },
    ],
    container: { x: 100, y: 50, width: 137, height: 61, rotation: 27 },
    carried: [
      { x: 11, y: 7, width: 40, height: 25, rotation: 13 },
      { x: 4, y: 9, width: 17, height: 8, rotation: -8, skew: 15 },
    ],
  },
];

/** A scale about a fixed point — the matrix every resize gesture produces. */
function scaleAbout(fixed: Point, sx: number, sy: number): Affine2D {
  return {
    a: sx,
    b: 0,
    c: 0,
    d: sy,
    tx: fixed.x - fixed.x * sx,
    ty: fixed.y - fixed.y * sy,
  };
}

describe('applyScopeTransform carries a subtree', () => {
  it.each(CARRY_CASES)('$name', ({ matrices, container, carried }) => {
    // Each carried entry sits inside the previous one, so the last case is a
    // grandchild and the frame it is measured against is two boxes deep.
    const chainOf = (index: number): TransformComponent[] =>
      index === 0 ? [container] : [container, ...carried.slice(0, index)];

    const scope = scopeWith(
      [{ id: 'container', ...container }],
      carried.map((member, index) => ({
        id: `carried${index}`,
        containerId: index === 0 ? 'container' : `carried${index - 1}`,
        ...member,
      })),
    );

    for (const { label, matrix } of matrices) {
      const patches = applyScopeTransform(scope, matrix);
      const containerBox = boxOf(patches.get('container')!);
      const carriedBoxes = carried.map((_, index) =>
        boxOf(patches.get(`carried${index}`)!),
      );
      const patchedChain = (index: number): TransformComponent[] =>
        index === 0
          ? [containerBox]
          : [containerBox, ...carriedBoxes.slice(0, index)];

      if (matrix === IDENTITY_AFFINE) {
        const child = carriedBoxes[0]!;
        expect(child.x).toBeCloseTo(11, 9);
        expect(child.y).toBeCloseTo(7, 9);
        expect(child.width).toBeCloseTo(40, 9);
        expect(child.height).toBeCloseTo(25, 9);
        expect(child.rotation).toBeCloseTo(13, 9);
        continue;
      }

      for (const [index, member] of carried.entries()) {
        expectSamePoints(
          cornersInScope(patchedChain(index), carriedBoxes[index]!),
          cornersInScope(chainOf(index), member).map((corner) =>
            mapAffinePoint(matrix, corner),
          ),
          label,
        );
      }
    }
  });

  it('emits one entry per member and per carried node, members first', () => {
    const scope = scopeWith(
      [{ id: 'a', x: 0, y: 0, width: 10, height: 10, rotation: 0 }],
      [
        {
          id: 'k',
          containerId: 'a',
          x: 1,
          y: 2,
          width: 3,
          height: 4,
          rotation: 0,
        },
      ],
    );
    expect([...applyScopeTransform(scope, IDENTITY_AFFINE).keys()]).toEqual([
      'a',
      'k',
    ]);
  });
});

describe('applyScopeTransform is a pure read of the snapshot', () => {
  it('does not mutate the members it was given', () => {
    const scope = scopeWith([
      { id: 'a', x: 10, y: 20, width: 100, height: 50, rotation: 37, skew: 10 },
    ]);
    const before = { ...scope.members[0]!.transform };
    applyScopeTransform(scope, { a: 2, b: 0, c: 0, d: 0.5, tx: 5, ty: 5 });
    expect(scope.members[0]!.transform).toEqual(before);
  });

  it('reads nothing but the member sets', () => {
    // `bounds`, `orientation`, `parentId` and `parentWorld` describe the scope
    // as a WHOLE and belong to the gestures that build the matrix. Reading one
    // here would silently couple this function to a pivot it does not own.
    // `carried` is the second member set and nothing else: the box the handles
    // ride is still measured from the SELECTED members, so a subtree hanging
    // outside its container cannot move a handle.
    const scope = scopeWith([
      { id: 'a', x: 10, y: 20, width: 100, height: 50, rotation: 0 },
    ]);
    const membersOnly = new Proxy(scope, {
      get(target, property, receiver) {
        if (property !== 'members' && property !== 'carried') {
          throw new Error(`applyScopeTransform read scope.${String(property)}`);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    expect(() =>
      applyScopeTransform(membersOnly, IDENTITY_AFFINE),
    ).not.toThrow();
  });
});
