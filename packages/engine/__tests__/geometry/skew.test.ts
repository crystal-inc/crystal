import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  decomposeAffine,
  invertAffine,
  isPersistableSkew,
  MAX_ABS_SKEW_DEG,
  transformAffine,
} from '../../src/geometry/affine';
import type { TransformComponent } from '../../src/nodes/types';
import { REFERENCE_SHEAR_45 } from './__goldens__/referenceTransforms';

const box = (over: Partial<TransformComponent> = {}): TransformComponent => ({
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
  ...over,
});

const hypot = (x: number, y: number) => Math.sqrt(x * x + y * y);
const dot = (m: { a: number; b: number; c: number; d: number }) =>
  m.a * m.c + m.b * m.d;
const determinant = (m: { a: number; b: number; c: number; d: number }) =>
  m.a * m.d - m.b * m.c;

describe('transformAffine — skew', () => {
  it('leaves the axes perpendicular when skew is absent', () => {
    expect(dot(transformAffine(box({ rotation: 30 })))).toBeCloseTo(0, 10);
  });

  it('keeps both axes unit-length regardless of skew', () => {
    const m = transformAffine(box({ rotation: 30, skew: 20 }));
    expect(hypot(m.a, m.b)).toBeCloseTo(1, 10);
    expect(hypot(m.c, m.d)).toBeCloseTo(1, 10);
  });

  it('opens the angle between the axes to 90 - skew', () => {
    const m = transformAffine(box({ skew: 30 }));
    expect((Math.acos(dot(m)) * 180) / Math.PI).toBeCloseTo(60, 6);
  });

  it('reproduces the reference matrix measured in the audit', () => {
    const m = transformAffine(
      box({
        rotation: REFERENCE_SHEAR_45.rotationDeg,
        skew: REFERENCE_SHEAR_45.skewDeg,
      }),
    );
    expect(m.a).toBeCloseTo(REFERENCE_SHEAR_45.axisX.x, 3);
    expect(m.b).toBeCloseTo(REFERENCE_SHEAR_45.axisX.y, 3);
    expect(m.c).toBeCloseTo(REFERENCE_SHEAR_45.axisY.x, 3);
    expect(m.d).toBeCloseTo(REFERENCE_SHEAR_45.axisY.y, 3);
  });

  it('rotation and skew are independent — a rotated square is not a sheared one', () => {
    expect(dot(transformAffine(box({ rotation: 45 })))).toBeCloseTo(0, 10);
    expect(dot(transformAffine(box({ skew: 45 })))).not.toBeCloseTo(0, 3);
  });
});

// Rotations chosen so sin and cos are both comfortably away from zero: this
// block is about exact bit patterns, and near-zero entries would be rewritten
// by the module's own near-zero snap before the assertion could see them.
const SAFE_ROTATIONS = [30, 37, 137, -22, 250];

describe('transformAffine — the Y column when skew is absent', () => {
  it.each(SAFE_ROTATIONS)(
    'is bit-for-bit (-sin, cos) at rotation %s',
    (rotation) => {
      const radians = (rotation * Math.PI) / 180;
      const m = transformAffine(box({ rotation }));

      // toBe, not toBeCloseTo: adding the field must change the pre-existing
      // matrix by exactly nothing, which is what lets Tasks 4 and 5 assert
      // their migrations are no-ops without reaching for a tolerance.
      expect(m.c).toBe(-Math.sin(radians));
      expect(m.d).toBe(Math.cos(radians));
    },
  );

  it('is identical whether skew is absent or an explicit zero', () => {
    expect(transformAffine(box({ rotation: 37 }))).toEqual(
      transformAffine(box({ rotation: 37, skew: 0 })),
    );
  });
});

describe('transformAffine — flip and skew together', () => {
  it('negates the X column and leaves the Y column untouched', () => {
    const plain = transformAffine(box({ rotation: 25, skew: 40 }));
    const flipped = transformAffine(
      box({ rotation: 25, skew: 40, flipHorizontal: true }),
    );

    expect(flipped.a).toBe(-plain.a);
    expect(flipped.b).toBe(-plain.b);
    expect(flipped.c).toBe(plain.c);
    expect(flipped.d).toBe(plain.d);
  });

  it('keeps the sheared Y axis unit-length under a flip', () => {
    const m = transformAffine(
      box({ rotation: 25, skew: 40, flipHorizontal: true }),
    );
    expect(hypot(m.a, m.b)).toBeCloseTo(1, 10);
    expect(hypot(m.c, m.d)).toBeCloseTo(1, 10);
  });

  it('flips the sign of the determinant, which is why the docs say ±cos(skew)', () => {
    const skew = 40;
    const plain = transformAffine(box({ rotation: 25, skew }));
    const flipped = transformAffine(
      box({ rotation: 25, skew, flipHorizontal: true }),
    );
    const expected = Math.cos((skew * Math.PI) / 180);

    expect(determinant(plain)).toBeCloseTo(expected, 12);
    expect(determinant(flipped)).toBeCloseTo(-expected, 12);
  });
});

// The load-bearing claim under MAX_ABS_SKEW_DEG: everything the bound rejects
// beyond the singular angles is a DUPLICATE of something it accepts, so the
// bound removes ambiguity rather than expressiveness. These call transformAffine
// with skews the validators reject — deliberately, since the whole point is to
// show what is lost by rejecting them, which is nothing.
describe('transformAffine — skew ±180° is the same matrix under a flip', () => {
  const expectSameLinearPart = (
    left: ReturnType<typeof transformAffine>,
    right: ReturnType<typeof transformAffine>,
  ) => {
    expect(left.a).toBeCloseTo(right.a, 12);
    expect(left.b).toBeCloseTo(right.b, 12);
    expect(left.c).toBeCloseTo(right.c, 12);
    expect(left.d).toBeCloseTo(right.d, 12);
  };

  it('re-encodes an out-of-range skew as an in-range one', () => {
    expectSameLinearPart(
      transformAffine(box({ rotation: 0, skew: 120 })),
      transformAffine(box({ rotation: 180, skew: -60, flipHorizontal: true })),
    );
  });

  it.each([
    [0, 100],
    [37, 95],
    [-64, 179],
    [211, -140],
  ])(
    'holds at rotation %s with an out-of-range skew of %s',
    (rotation, skew) => {
      expectSameLinearPart(
        transformAffine(box({ rotation, skew })),
        transformAffine(
          box({
            rotation: rotation + 180,
            skew: skew - 180,
            flipHorizontal: true,
          }),
        ),
      );
    },
  );
});

// Why MAX_ABS_SKEW_DEG exists, pinned as behaviour instead of left to prose:
// the determinant is `±cos(skew)` (negative under a flip), so the bound sits
// exactly where the matrix stops being invertible.
describe('transformAffine — the singular boundary', () => {
  it('has determinant cos(skew) at any rotation', () => {
    const m = transformAffine(box({ rotation: 37, skew: 25 }));
    expect(determinant(m)).toBeCloseTo(Math.cos((25 * Math.PI) / 180), 10);
  });

  it('stays invertible immediately below the bound', () => {
    const m = transformAffine(box({ skew: MAX_ABS_SKEW_DEG - 0.001 }));
    expect(() => invertAffine(m)).not.toThrow();
  });

  it('collapses to a singular matrix at the bound', () => {
    const m = transformAffine(box({ skew: MAX_ABS_SKEW_DEG }));
    expect(determinant(m)).toBeCloseTo(0, 10);
    expect(() => invertAffine(m)).toThrow(/singular/);
  });
});

describe('decomposeAffine', () => {
  // The same frozen measurement `transformAffine` is checked against above, read
  // the other way round. Using one golden for both directions is what makes the
  // pair provably inverse rather than merely self-consistent.
  it('reads back the reference matrix measured in the audit', () => {
    const d = decomposeAffine({
      a: REFERENCE_SHEAR_45.axisX.x,
      b: REFERENCE_SHEAR_45.axisX.y,
      c: REFERENCE_SHEAR_45.axisY.x,
      d: REFERENCE_SHEAR_45.axisY.y,
      tx: 0,
      ty: 0,
    });

    expect(d.rotation).toBeCloseTo(REFERENCE_SHEAR_45.rotationDeg, 2);
    // One decimal, because that is all the golden itself pins down: its
    // `skewDeg` is `90 - angleBetweenAxesDeg`, and that angle was recorded as a
    // 2-decimal `arccos`, which already costs ~0.017° against the arccos of the
    // matrix entries next to it. Asking for more would be testing the rounding
    // in the golden, not the decomposition.
    expect(d.skew).toBeCloseTo(REFERENCE_SHEAR_45.skewDeg, 1);
    expect(d.scaleX).toBeCloseTo(1, 4);
    expect(d.scaleY).toBeCloseTo(1, 4);
  });

  it('puts a mirror in scaleX instead of spinning the rotation by 180°', () => {
    const d = decomposeAffine(transformAffine(box({ flipHorizontal: true })));

    expect(d.rotation).toBeCloseTo(0, 12);
    expect(d.scaleX).toBeCloseTo(-1, 12);
    expect(d.scaleY).toBeCloseTo(1, 12);
    expect(d.skew).toBeCloseTo(0, 12);
  });

  it('reports the stretch that nesting two skews produces', () => {
    const skewed = transformAffine(box({ skew: 45 }));
    const nested = {
      a: skewed.a * skewed.a + skewed.c * skewed.b,
      b: skewed.b * skewed.a + skewed.d * skewed.b,
      c: skewed.a * skewed.c + skewed.c * skewed.d,
      d: skewed.b * skewed.c + skewed.d * skewed.d,
      tx: 0,
      ty: 0,
    };

    expect(decomposeAffine(nested).scaleY).toBeGreaterThan(1.3);
  });

  // A half-turn is the one angle with two names. `atan2` picks between them on
  // the sign of a zero, so without wrapping this would return -180 or +180
  // depending on the flip — pinned here because the property below deliberately
  // stops short of the boundary.
  it('gives a half-turn one name whichever way it is built', () => {
    expect(decomposeAffine(transformAffine(box({ rotation: 180 }))).rotation).toBe(
      -180,
    );
    expect(
      decomposeAffine(transformAffine(box({ rotation: 180, flipHorizontal: true })))
        .rotation,
    ).toBe(-180);
    expect(decomposeAffine(transformAffine(box({ rotation: -180 }))).rotation).toBe(
      -180,
    );
  });

  // The inverse property over the whole model: every transform the component can
  // hold must come back out of its own matrix.
  it('recovers the rotation and skew of any transform the model can hold', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -179, max: 179 }),
        fc.integer({ min: -80, max: 80 }),
        fc.boolean(),
        (rotation, skew, flipHorizontal) => {
          const d = decomposeAffine(
            transformAffine(box({ rotation, skew, flipHorizontal })),
          );

          expect(d.rotation).toBeCloseTo(rotation, 6);
          expect(d.skew).toBeCloseTo(skew, 6);
          expect(d.scaleX).toBeCloseTo(flipHorizontal ? -1 : 1, 6);
          expect(d.scaleY).toBeCloseTo(1, 6);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('isPersistableSkew', () => {
  // The guarantee, stated as an implication rather than as a threshold, so it
  // survives any retune of either the angle bound or the determinant epsilon.
  it.each([
    0,
    30,
    -30,
    MAX_ABS_SKEW_DEG - 1,
    MAX_ABS_SKEW_DEG - 1e-6,
    MAX_ABS_SKEW_DEG - 1e-10,
    MAX_ABS_SKEW_DEG - 1e-11,
    MAX_ABS_SKEW_DEG,
    MAX_ABS_SKEW_DEG + 30,
    -(MAX_ABS_SKEW_DEG + 30),
    180,
  ])('accepting %s implies the matrix can be inverted', (skew) => {
    const invert = () => invertAffine(transformAffine(box({ skew })));

    if (isPersistableSkew(skew)) {
      expect(invert).not.toThrow();
    } else {
      expect(isPersistableSkew(skew)).toBe(false);
    }
  });

  // The gap the angle bound alone leaves: strictly inside ±90, still singular.
  it('rejects a skew inside the angle bound whose determinant is still zero', () => {
    const nearlySquare = 89.9999999999999;

    expect(Math.abs(nearlySquare)).toBeLessThan(MAX_ABS_SKEW_DEG);
    expect(isPersistableSkew(nearlySquare)).toBe(false);
    expect(() =>
      invertAffine(transformAffine(box({ skew: nearlySquare }))),
    ).toThrow(/singular/);
  });

  it('accepts a skew close enough to the bound to still invert', () => {
    const steep = MAX_ABS_SKEW_DEG - 1e-9;

    expect(isPersistableSkew(steep)).toBe(true);
    expect(() =>
      invertAffine(transformAffine(box({ skew: steep }))),
    ).not.toThrow();
  });
});
