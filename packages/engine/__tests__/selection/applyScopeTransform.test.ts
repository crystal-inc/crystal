import { describe, expect, it } from 'vitest';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import {
  concatAffine,
  getRotatedCornersWorld,
  mapAffinePoint,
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

/**
 * A scope carrying nothing but its members.
 *
 * `bounds`, `orientation`, `parentId` and `parentWorld` are deliberately filled
 * with placeholders: `applyScopeTransform` consumes the members and the matrix
 * and nothing else, which the proxy test at the bottom of this file states
 * outright.
 */
function scopeWith(members: readonly MemberSpec[]): Scope {
  return {
    parentId: 'f1',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation: 0,
  };
}

describe('applyScopeTransform', () => {
  it('leaves every member untouched under the identity matrix', () => {
    const scope = scopeWith([{ id: 'a', x: 10, y: 20, width: 100, height: 50, rotation: 0 }]);
    const patch = applyScopeTransform(scope, IDENTITY_AFFINE).get('a')!;
    expect(patch.x).toBeCloseTo(10, 9);
    expect(patch.y).toBeCloseTo(20, 9);
    expect(patch.width).toBeCloseTo(100, 9);
    expect(patch.height).toBeCloseTo(50, 9);
    expect(patch.rotation).toBeCloseTo(0, 9);
  });

  it('folds scale into width and height, never emitting a scale field', () => {
    const scope = scopeWith([{ id: 'a', x: 0, y: 0, width: 100, height: 50, rotation: 0 }]);
    const scaleX2 = { a: 2, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const patch = applyScopeTransform(scope, scaleX2).get('a')!;
    expect(patch.width).toBeCloseTo(200, 9);
    expect(patch.height).toBeCloseTo(50, 9);
    expect(patch).not.toHaveProperty('scaleX');
    expect(patch).not.toHaveProperty('scaleY');
  });

  it('turns a negative scale into a flip, never a negative size', () => {
    const scope = scopeWith([{ id: 'a', x: 0, y: 0, width: 100, height: 50, rotation: 0 }]);
    const mirrorX = { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const patch = applyScopeTransform(scope, mirrorX).get('a')!;
    expect(patch.width).toBeGreaterThan(0);
    expect(patch.height).toBeGreaterThan(0);
    expect(patch.flipHorizontal).toBe(true);
  });

  it('leaves a ROTATED member untouched under the identity matrix', () => {
    // This case exists to catch deriving the position from a CORNER rather than
    // from the CENTRE. At rotation 0 both routes agree, so a test on an
    // unrotated member cannot tell a correct implementation from a broken one.
    const scope = scopeWith([{ id: 'a', x: 10, y: 20, width: 100, height: 50, rotation: 37 }]);
    const patch = applyScopeTransform(scope, IDENTITY_AFFINE).get('a')!;
    expect(patch.x).toBeCloseTo(10, 9);
    expect(patch.y).toBeCloseTo(20, 9);
    expect(patch.rotation).toBeCloseTo(37, 9);
  });

  it('produces one entry per member', () => {
    const scope = scopeWith([
      { id: 'a', x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      { id: 'b', x: 50, y: 0, width: 10, height: 10, rotation: 0 },
    ]);
    expect([...applyScopeTransform(scope, IDENTITY_AFFINE).keys()]).toEqual(['a', 'b']);
  });
});

/**
 * A rotation about the ORIGIN of parent space, built through the canonical
 * converter: a zero-sized box has its centre at its origin, so rotating it about
 * that centre is a pure rotation with no translation.
 */
function rotationAboutOrigin(degrees: number): Affine2D {
  return transformAffine({ x: 0, y: 0, width: 0, height: 0, rotation: degrees });
}

/** Assert every field the model can hold is present, then read the patch as the
 *  complete box it describes. */
function boxOf(patch: Partial<TransformComponent>): TransformComponent {
  const fields = ['x', 'y', 'width', 'height', 'rotation', 'skew', 'flipHorizontal'] as const;
  for (const field of fields) {
    // A patch is MERGED onto the node's existing transform, so a field the
    // result does not mention keeps whatever was there before. Omitting `skew`
    // or `flipHorizontal` therefore leaves a stale shear or reflection behind.
    expect(Object.hasOwn(patch, field), `the patch omits '${field}'`).toBe(true);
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
  return getRotatedCornersWorld(t.x, t.y, t.width, t.height, t.rotation, t.skew ?? 0);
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
function expectSamePoints(actual: readonly Point[], expected: readonly Point[]): void {
  expect(actual).toHaveLength(expected.length);
  const unmatched = [...actual];
  for (const want of expected) {
    const at = unmatched.findIndex((p) => Math.hypot(p.x - want.x, p.y - want.y) < 1e-9);
    expect(
      at,
      `no corner near (${want.x}, ${want.y}) among ${JSON.stringify(unmatched)}`,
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
    matrix: rotationAboutOrigin(30),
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
    matrix: rotationAboutOrigin(30),
    member: { x: 30, y: 60, width: 120, height: 40, rotation: 15, skew: 25 },
  },
  {
    name: 'a mirroring matrix',
    matrix: { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    member: { x: 30, y: 60, width: 120, height: 40, rotation: 25 },
  },
  {
    name: 'a member that is already mirrored',
    matrix: rotationAboutOrigin(30),
    member: { x: 30, y: 60, width: 120, height: 40, rotation: 25, flipHorizontal: true },
  },
  {
    name: 'rotation, scale and translation at once',
    matrix: concatAffine(rotationAboutOrigin(30), {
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
    const scope = scopeWith([{ id: 'a', x: 100, y: 0, width: 10, height: 10, rotation: 0 }]);
    const patch = applyScopeTransform(scope, rotationAboutOrigin(90)).get('a')!;
    expect(patch.x).toBeCloseTo(-10, 9);
    expect(patch.y).toBeCloseTo(100, 9);
    expect(patch.rotation).toBeCloseTo(90, 9);
  });
});

describe('applyScopeTransform mirroring', () => {
  const mirrorX: Affine2D = { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

  it('keeps an already-mirrored member mirrored under the identity matrix', () => {
    // The composed matrix ALREADY carries the member's own reflection, so the
    // answer is read off it directly. Toggling the member's stored flag by the
    // composed determinant would double-count and un-mirror this member.
    const scope = scopeWith([
      { id: 'a', x: 0, y: 0, width: 100, height: 50, rotation: 0, flipHorizontal: true },
    ]);
    const patch = applyScopeTransform(scope, IDENTITY_AFFINE).get('a')!;
    expect(patch.flipHorizontal).toBe(true);
    expect(patch.rotation).toBeCloseTo(0, 9);
    expect(patch.x).toBeCloseTo(0, 9);
    expect(patch.y).toBeCloseTo(0, 9);
  });

  it('cancels a mirror against an already-mirrored member', () => {
    const scope = scopeWith([
      { id: 'a', x: 0, y: 0, width: 100, height: 50, rotation: 0, flipHorizontal: true },
    ]);
    const patch = applyScopeTransform(scope, mirrorX).get('a')!;
    expect(patch.flipHorizontal).toBe(false);
  });

  it('reports no mirror when there is none', () => {
    const scope = scopeWith([{ id: 'a', x: 0, y: 0, width: 100, height: 50, rotation: 0 }]);
    const patch = applyScopeTransform(scope, IDENTITY_AFFINE).get('a')!;
    expect(patch.flipHorizontal).toBe(false);
  });
});

describe('applyScopeTransform shear', () => {
  /**
   * Hand-computed. The matrix `(1 0 / 1 1)` leaves the X axis alone and sends
   * the Y axis to `(1, 1)`: 45° off the X axis, so the shear is 45° and the Y
   * side grows by `√2`. The member's centre (50, 25) moves to (75, 25), and the
   * origin follows by subtracting half of each NEW side.
   */
  it('lands a shearing matrix as skew, with the side length it lengthens', () => {
    const scope = scopeWith([{ id: 'a', x: 0, y: 0, width: 100, height: 50, rotation: 0 }]);
    const shear: Affine2D = { a: 1, b: 0, c: 1, d: 1, tx: 0, ty: 0 };
    const patch = applyScopeTransform(scope, shear).get('a')!;
    expect(patch.skew).toBeCloseTo(45, 9);
    expect(patch.rotation).toBeCloseTo(0, 9);
    expect(patch.width).toBeCloseTo(100, 9);
    expect(patch.height).toBeCloseTo(50 * Math.SQRT2, 9);
    expect(patch.x).toBeCloseTo(25, 9);
    expect(patch.y).toBeCloseTo(25 - 25 * Math.SQRT2, 9);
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

  it('reads nothing but the members', () => {
    // `bounds`, `orientation`, `parentId` and `parentWorld` describe the scope
    // as a WHOLE and belong to the gestures that build the matrix. Reading one
    // here would silently couple this function to a pivot it does not own.
    const scope = scopeWith([{ id: 'a', x: 10, y: 20, width: 100, height: 50, rotation: 0 }]);
    const membersOnly = new Proxy(scope, {
      get(target, property, receiver) {
        if (property !== 'members') {
          throw new Error(`applyScopeTransform read scope.${String(property)}`);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    expect(() => applyScopeTransform(membersOnly, IDENTITY_AFFINE)).not.toThrow();
  });
});
