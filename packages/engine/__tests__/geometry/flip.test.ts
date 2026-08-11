import { describe, it, expect } from 'vitest';
import {
  flipTransform,
  visualToStoredCorner,
  type FlipAxis,
} from '../../src/geometry/flip';
import {
  isPersistableSkew,
  transformAffine,
  MAX_ABS_SKEW_DEG,
  type Affine2D,
} from '../../src/geometry/affine';

describe('flipTransform — horizontal axis', () => {
  it('toggles flipHorizontal AND negates rotation', () => {
    expect(flipTransform({ flipHorizontal: false, rotation: 0 }, 'horizontal'))
      .toEqual({ flipHorizontal: true, rotation: 0, skew: 0 });
    expect(flipTransform({ flipHorizontal: true, rotation: 0 }, 'horizontal'))
      .toEqual({ flipHorizontal: false, rotation: 0, skew: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 20 }, 'horizontal'))
      .toEqual({ flipHorizontal: true, rotation: -20, skew: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 90 }, 'horizontal'))
      .toEqual({ flipHorizontal: true, rotation: -90, skew: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 30 }, 'horizontal').rotation)
      .toBe(-30);
  });
});

describe('flipTransform — vertical axis', () => {
  it('toggles flipHorizontal AND maps rotation θ → 180° - θ canonically', () => {
    expect(flipTransform({ flipHorizontal: false, rotation: 0 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: -180, skew: 0 });
    expect(flipTransform({ flipHorizontal: true, rotation: 0 }, 'vertical'))
      .toEqual({ flipHorizontal: false, rotation: -180, skew: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 180 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 0, skew: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 20 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 160, skew: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 90 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 90, skew: 0 });
  });
});

describe('flipTransform — identities', () => {
  it('flipping twice along the same axis returns to identity', () => {
    const start = { flipHorizontal: false, rotation: 30, skew: 0 };
    const twiceH = flipTransform(flipTransform(start, 'horizontal'), 'horizontal');
    expect(twiceH).toEqual(start);

    const twiceV = flipTransform(flipTransform(start, 'vertical'), 'vertical');
    expect(twiceV).toEqual(start);
  });

  it('flipH ∘ flipV applied to identity (rotation 0) gives -180° rotation', () => {
    const start = { flipHorizontal: false, rotation: 0 };
    const result = flipTransform(flipTransform(start, 'horizontal'), 'vertical');
    // flipH then flipV: each toggles flipH, so back to start. Each negates
    // rotation differently; composed effect is rotation(180°).
    expect(result.flipHorizontal).toBe(false);
    expect(result.rotation).toBe(-180);
  });
});

describe('flipTransform — skew', () => {
  it('negates skew on a horizontal flip', () => {
    expect(flipTransform({ flipHorizontal: false, rotation: 0, skew: 30 }, 'horizontal').skew)
      .toBeCloseTo(-30, 10);
    expect(flipTransform({ flipHorizontal: true, rotation: 0, skew: -47.5 }, 'horizontal').skew)
      .toBeCloseTo(47.5, 10);
  });

  it('negates skew on a vertical flip', () => {
    expect(flipTransform({ flipHorizontal: false, rotation: 0, skew: 30 }, 'vertical').skew)
      .toBeCloseTo(-30, 10);
    expect(flipTransform({ flipHorizontal: true, rotation: 0, skew: -47.5 }, 'vertical').skew)
      .toBeCloseTo(47.5, 10);
  });

  it('is an involution on skew — flipping twice restores it, having actually moved it once', () => {
    const start = { flipHorizontal: false, rotation: 17, skew: 22 };
    const once = flipTransform(start, 'horizontal');
    // Pin the INTERMEDIATE too: an involution assertion alone is satisfied by a
    // no-op flip, so the round trip only means something once the single step is
    // known to have changed both angles.
    expect(once.skew).toBeCloseTo(-22, 10);
    expect(once.rotation).toBeCloseTo(-17, 10);

    const twice = flipTransform(once, 'horizontal');
    expect(twice.skew).toBeCloseTo(22, 10);
    expect(twice.rotation).toBeCloseTo(17, 10);
  });

  it('defaults skew to zero when absent, and to POSITIVE zero', () => {
    const out = flipTransform({ flipHorizontal: false, rotation: 0 }, 'horizontal');
    // `toBe` is `Object.is`, so this also rejects `-0` — the value unary
    // negation would have produced.
    expect(out.skew).toBe(0);
    expect(flipTransform({ flipHorizontal: false, rotation: 0, skew: 0 }, 'vertical').skew).toBe(0);
  });

  it('preserves persistability: |-skew| = |skew|, so a legal skew stays legal', () => {
    // Asserted against the bound BY NAME rather than a literal, so retuning the
    // constant cannot silently invalidate the claim.
    const nearBound = MAX_ABS_SKEW_DEG - 1e-6;
    expect(isPersistableSkew(nearBound)).toBe(true);
    for (const axis of ['horizontal', 'vertical'] as const) {
      const out = flipTransform({ flipHorizontal: false, rotation: 12, skew: nearBound }, axis);
      expect(Math.abs(out.skew)).toBe(Math.abs(nearBound));
      expect(isPersistableSkew(out.skew)).toBe(true);
    }
  });
});

/**
 * Reflect an affine about the point `(cx, cy)` — `T(c) ∘ diag(±1, ∓1) ∘ T(-c)`
 * composed onto `m`. This is what "the user flipped the shape in place" means
 * geometrically, expressed WITHOUT reference to the stored representation, so
 * comparing against it tests the stored form rather than restating it.
 */
function reflectAboutPoint(m: Affine2D, axis: FlipAxis, cx: number, cy: number): Affine2D {
  const sx = axis === 'horizontal' ? -1 : 1;
  const sy = axis === 'horizontal' ? 1 : -1;
  return {
    a: sx * m.a,
    b: sy * m.b,
    c: sx * m.c,
    d: sy * m.d,
    tx: cx + sx * (m.tx - cx),
    ty: cy + sy * (m.ty - cy),
  };
}

describe('flipTransform — the stored result IS the mirrored matrix', () => {
  // `flipTransform` returns a representation; only the matrix it decodes to is
  // observable. Every case below builds the mirrored matrix independently and
  // requires the stored form to reproduce it exactly — which is what makes a
  // wrong skew sign (or a skew passed through unchanged) fail here, where the
  // representation-level assertions above could only restate the formula.
  const cases = [
    { name: 'skewed, unrotated', x: 40, y: -12, width: 120, height: 70, rotation: 0, skew: 23, flipHorizontal: false },
    { name: 'skewed and rotated', x: -5, y: 8, width: 90, height: 140, rotation: 37, skew: 23, flipHorizontal: false },
    { name: 'negative skew', x: 0, y: 0, width: 200, height: 60, rotation: 125, skew: -41.25, flipHorizontal: false },
    { name: 'already mirrored', x: 13, y: 77, width: 64, height: 64, rotation: 200, skew: 18.5, flipHorizontal: true },
    { name: 'no skew at all', x: 3, y: 4, width: 30, height: 50, rotation: 63, flipHorizontal: false },
  ] as const;

  for (const axis of ['horizontal', 'vertical'] as const) {
    for (const base of cases) {
      it(`${axis}: ${base.name}`, () => {
        const flipped = { ...base, ...flipTransform(base, axis) };
        const centerX = base.x + base.width / 2;
        const centerY = base.y + base.height / 2;
        const expected = reflectAboutPoint(transformAffine(base), axis, centerX, centerY);
        const actual = transformAffine(flipped);

        for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
          expect(actual[key], `entry ${key}`).toBeCloseTo(expected[key], 10);
        }
      });
    }
  }

  it('a flip is never a no-op — the mirrored matrix genuinely differs', () => {
    // Guards the loop above against passing vacuously: if `reflectAboutPoint`
    // returned its input, every case would hold for a `flipTransform` that did
    // nothing at all.
    const base = { x: 40, y: -12, width: 120, height: 70, rotation: 37, skew: 23, flipHorizontal: false };
    const original = transformAffine(base);
    for (const axis of ['horizontal', 'vertical'] as const) {
      const mirrored = reflectAboutPoint(original, axis, base.x + base.width / 2, base.y + base.height / 2);
      expect(mirrored).not.toEqual(original);
      expect(transformAffine({ ...base, ...flipTransform(base, axis) })).not.toEqual(original);
    }
  });
});

describe('visualToStoredCorner — maps a box-corner index to the stored radius index', () => {
  // Stored corner order is [TL, TR, BR, BL] = indices [0, 1, 2, 3].
  // A horizontal flip mirrors WHICH stored radius paints at each box corner
  // (the box corners themselves don't move), so visual TL ↔ stored TR, etc.
  it('is the identity when not flipped', () => {
    expect([0, 1, 2, 3].map((i) => visualToStoredCorner(i as 0 | 1 | 2 | 3, false))).toEqual([
      0, 1, 2, 3,
    ]);
  });

  it('swaps horizontal neighbours when flipped', () => {
    // visual TL(0) → stored TR(1), visual TR(1) → stored TL(0),
    // visual BR(2) → stored BL(3), visual BL(3) → stored BR(2).
    expect(visualToStoredCorner(0, true)).toBe(1);
    expect(visualToStoredCorner(1, true)).toBe(0);
    expect(visualToStoredCorner(2, true)).toBe(3);
    expect(visualToStoredCorner(3, true)).toBe(2);
  });

  it('is its own inverse (a second flip restores the original index)', () => {
    for (const i of [0, 1, 2, 3] as const) {
      expect(visualToStoredCorner(visualToStoredCorner(i, true), true)).toBe(i);
    }
  });
});
