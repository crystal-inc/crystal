/**
 * Property-based invariants for `flipTransform`.
 *
 * The canonical 2D reflection identities must hold for any rotation /
 * flip-state combination:
 *   I-F1: Two horizontal flips = identity (modulo rotation unchanged).
 *   I-F2: Two vertical flips = identity (modulo rotation, mod 360).
 *   I-F3: `flipH ∘ flipV` is equivalent to rotation(180°) regardless of start.
 *   I-F4: Output rotation is always in [-180, 180).
 *   I-F5: Skew is negated, and the negation keeps it storable.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { flipTransform } from '../../../src/geometry/flip';
import {
  isPersistableSkew,
  MAX_ABS_SKEW_DEG,
} from '../../../src/geometry/affine';

/**
 * Any skew the model is allowed to hold. Generated up to the bound BY NAME and
 * then filtered through the same predicate the persistence boundaries use, so
 * the near-singular sliver just inside `MAX_ABS_SKEW_DEG` — which the angle
 * bound admits but the determinant bound does not — is excluded here exactly as
 * it is there, without this file restating either rule.
 */
const persistableSkewArb = fc
  .double({ min: -MAX_ABS_SKEW_DEG, max: MAX_ABS_SKEW_DEG, noNaN: true })
  .filter(isPersistableSkew);

const transformArb = fc.record({
  flipHorizontal: fc.boolean(),
  rotation: fc.integer({ min: 0, max: 359 }),
  skew: persistableSkewArb,
});

function rotationsEquivalent(a: number, b: number): boolean {
  return (((a - b) % 360) + 360) % 360 === 0;
}

describe('flipTransform invariants', () => {
  it('I-F1: 2× horizontal flip = identity', () => {
    fc.assert(
      fc.property(transformArb, (t) => {
        const once = flipTransform(t, 'horizontal');
        const twice = flipTransform(once, 'horizontal');
        expect(twice.flipHorizontal).toBe(t.flipHorizontal);
        expect(rotationsEquivalent(twice.rotation, t.rotation)).toBe(true);
        // The single step must have MOVED the skew, or the round trip below is
        // satisfied by a flip that does nothing.
        expect(once.skew).toBeCloseTo(-t.skew, 10);
        expect(twice.skew).toBeCloseTo(t.skew, 10);
      }),
    );
  });

  it('I-F2: 2× vertical flip = identity (modulo 360°)', () => {
    fc.assert(
      fc.property(transformArb, (t) => {
        const once = flipTransform(t, 'vertical');
        const twice = flipTransform(once, 'vertical');
        expect(twice.flipHorizontal).toBe(t.flipHorizontal);
        expect(rotationsEquivalent(twice.rotation, t.rotation)).toBe(true);
        expect(once.skew).toBeCloseTo(-t.skew, 10);
        expect(twice.skew).toBeCloseTo(t.skew, 10);
      }),
    );
  });

  it('I-F3: flipH ∘ flipV maps rotation θ → θ + 180° (mod 360) and preserves flipHorizontal', () => {
    fc.assert(
      fc.property(transformArb, (t) => {
        // flipH negates rotation: θ → -θ
        // flipV maps rotation: -θ → 180 - (-θ) = 180 + θ
        // Both ops toggle flipH, so flipH ends back at start.
        const composed = flipTransform(
          flipTransform(t, 'horizontal'),
          'vertical',
        );
        expect(composed.flipHorizontal).toBe(t.flipHorizontal);
        expect(rotationsEquivalent(composed.rotation, t.rotation + 180)).toBe(
          true,
        );
        // A half turn does not shear anything, so the skew comes back untouched
        // — each of the two flips negated it once.
        expect(composed.skew).toBeCloseTo(t.skew, 10);
      }),
    );
  });

  it('I-F4: output rotation always in [-180, 180) — even for negative or out-of-range inputs', () => {
    const anyRotation = fc.integer({ min: -720, max: 720 });
    fc.assert(
      fc.property(
        fc.boolean(),
        anyRotation,
        fc.constantFrom('horizontal' as const, 'vertical' as const),
        (flipHorizontal, rotation, axis) => {
          const out = flipTransform({ flipHorizontal, rotation }, axis);
          expect(out.rotation).toBeGreaterThanOrEqual(-180);
          expect(out.rotation).toBeLessThan(180);
        },
      ),
    );
  });

  it('I-F5: skew is negated, and the negation is still storable', () => {
    fc.assert(
      fc.property(
        transformArb,
        fc.constantFrom('horizontal' as const, 'vertical' as const),
        (t, axis) => {
          const out = flipTransform(t, axis);
          expect(out.skew).toBeCloseTo(-t.skew, 10);
          // `flipTransform` now feeds a guarded write path, so the bound has to
          // hold on the OUTPUT, not just the input. Negation preserves
          // magnitude, so it does — pinned rather than assumed.
          expect(Math.abs(out.skew)).toBe(Math.abs(t.skew));
          expect(isPersistableSkew(out.skew)).toBe(true);
        },
      ),
    );
  });

  it('I-F5b: an absent skew flips to positive zero, not -0', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: -720, max: 720 }),
        fc.constantFrom('horizontal' as const, 'vertical' as const),
        (flipHorizontal, rotation, axis) => {
          // `Object.is` distinguishes the two zeros; a stored `-0` would make an
          // unsheared node's canonical form depend on its flip history.
          expect(
            Object.is(
              flipTransform({ flipHorizontal, rotation }, axis).skew,
              0,
            ),
          ).toBe(true);
        },
      ),
    );
  });
});
