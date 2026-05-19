/**
 * Property-based invariants for `flipTransform`.
 *
 * The canonical 2D reflection identities must hold for any rotation /
 * flip-state combination:
 *   I-F1: Two horizontal flips = identity (modulo rotation unchanged).
 *   I-F2: Two vertical flips = identity (modulo rotation, mod 360).
 *   I-F3: `flipH ∘ flipV` is equivalent to rotation(180°) regardless of start.
 *   I-F4: Output rotation is always in [0, 360).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { flipTransform } from '../../../src/geometry/flip';

const transformArb = fc.record({
  flipHorizontal: fc.boolean(),
  rotation: fc.integer({ min: 0, max: 359 }),
});

function rotationsEquivalent(a: number, b: number): boolean {
  return (((a - b) % 360) + 360) % 360 === 0;
}

describe('flipTransform invariants', () => {
  it('I-F1: 2× horizontal flip = identity', () => {
    fc.assert(
      fc.property(transformArb, (t) => {
        const twice = flipTransform(flipTransform(t, 'horizontal'), 'horizontal');
        expect(twice.flipHorizontal).toBe(t.flipHorizontal);
        expect(rotationsEquivalent(twice.rotation, t.rotation)).toBe(true);
      }),
    );
  });

  it('I-F2: 2× vertical flip = identity (modulo 360°)', () => {
    fc.assert(
      fc.property(transformArb, (t) => {
        const twice = flipTransform(flipTransform(t, 'vertical'), 'vertical');
        expect(twice.flipHorizontal).toBe(t.flipHorizontal);
        expect(rotationsEquivalent(twice.rotation, t.rotation)).toBe(true);
      }),
    );
  });

  it('I-F3: flipH ∘ flipV maps rotation θ → θ + 180° (mod 360) and preserves flipHorizontal', () => {
    fc.assert(
      fc.property(transformArb, (t) => {
        // flipH negates rotation: θ → -θ
        // flipV maps rotation: -θ → 180 - (-θ) = 180 + θ
        // Both ops toggle flipH, so flipH ends back at start.
        const composed = flipTransform(flipTransform(t, 'horizontal'), 'vertical');
        expect(composed.flipHorizontal).toBe(t.flipHorizontal);
        expect(rotationsEquivalent(composed.rotation, t.rotation + 180)).toBe(true);
      }),
    );
  });

  it('I-F4: output rotation always in [0, 360) — even for negative or out-of-range inputs', () => {
    const anyRotation = fc.integer({ min: -720, max: 720 });
    fc.assert(
      fc.property(fc.boolean(), anyRotation, fc.constantFrom('horizontal' as const, 'vertical' as const), (flipHorizontal, rotation, axis) => {
        const out = flipTransform({ flipHorizontal, rotation }, axis);
        expect(out.rotation).toBeGreaterThanOrEqual(0);
        expect(out.rotation).toBeLessThan(360);
      }),
    );
  });
});
