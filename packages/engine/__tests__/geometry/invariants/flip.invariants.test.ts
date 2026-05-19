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
        expect(twice.rotation).toBe(t.rotation);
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

  it('I-F3: flipH ∘ flipV adds 180° (mod 360) and preserves flipHorizontal', () => {
    fc.assert(
      fc.property(transformArb, (t) => {
        const composed = flipTransform(flipTransform(t, 'horizontal'), 'vertical');
        // flipH then flipV: first toggles, second toggles again → back to start.
        expect(composed.flipHorizontal).toBe(t.flipHorizontal);
        expect(rotationsEquivalent(composed.rotation, t.rotation + 180)).toBe(true);
      }),
    );
  });

  it('I-F4: vertical flip output rotation always in [0, 360) — even for negative inputs', () => {
    const anyRotation = fc.integer({ min: -720, max: 720 });
    fc.assert(
      fc.property(fc.boolean(), anyRotation, (flipHorizontal, rotation) => {
        const out = flipTransform({ flipHorizontal, rotation }, 'vertical');
        expect(out.rotation).toBeGreaterThanOrEqual(0);
        expect(out.rotation).toBeLessThan(360);
      }),
    );
  });
});
