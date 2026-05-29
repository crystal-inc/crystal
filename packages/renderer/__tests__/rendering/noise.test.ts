import { describe, it, expect } from 'vitest';
import { noise3 } from '../../src/rendering/noise';

describe('noise3', () => {
  it('stays within [-1, 1] (well under the ±1 bound) for a wide sample', () => {
    for (let x = -8; x <= 8; x += 0.37) {
      for (let y = -8; y <= 8; y += 0.53) {
        for (let z = 0; z <= 6; z += 0.71) {
          const n = noise3(x, y, z);
          expect(n).toBeGreaterThanOrEqual(-1);
          expect(n).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('is deterministic for the same inputs (fixed permutation, no RNG)', () => {
    expect(noise3(1.5, 2.25, 0.75)).toBe(noise3(1.5, 2.25, 0.75));
    expect(noise3(-3.1, 4.2, 9.9)).toBe(noise3(-3.1, 4.2, 9.9));
  });

  it('returns 0 at integer lattice points (gradient noise property)', () => {
    expect(noise3(0, 0, 0)).toBeCloseTo(0, 9);
    expect(noise3(1, 2, 3)).toBeCloseTo(0, 9);
    expect(noise3(-4, 5, -6)).toBeCloseTo(0, 9);
  });

  it('varies across space (a field, not a constant)', () => {
    const a = noise3(0.5, 0.5, 0.5);
    const b = noise3(5.5, 9.3, 2.1);
    expect(a).not.toBeCloseTo(b, 6);
  });

  it('varies across the time axis', () => {
    const a = noise3(2.3, 1.1, 0);
    const b = noise3(2.3, 1.1, 4.7);
    expect(a).not.toBeCloseTo(b, 6);
  });

  it('is smooth/continuous — tiny input deltas produce tiny output deltas', () => {
    const eps = 1e-4;
    const base = noise3(3.2, 1.7, 2.4);
    const nudged = noise3(3.2 + eps, 1.7, 2.4);
    // A 1e-4 step should move the output by well under 0.01 (Lipschitz-ish).
    expect(Math.abs(nudged - base)).toBeLessThan(0.01);
  });

  it('treats non-finite inputs as zero (never returns NaN)', () => {
    expect(Number.isNaN(noise3(Number.NaN, 0, 0))).toBe(false);
    expect(noise3(Number.NaN, 0, 0)).toBeCloseTo(noise3(0, 0, 0), 9);
    expect(noise3(0, Number.POSITIVE_INFINITY, 0)).toBeCloseTo(noise3(0, 0, 0), 9);
    expect(noise3(0, 0, Number.NEGATIVE_INFINITY)).toBeCloseTo(noise3(0, 0, 0), 9);
  });
});
