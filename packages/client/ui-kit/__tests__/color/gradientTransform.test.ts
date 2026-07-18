import { describe, it, expect } from 'vitest';
import {
  rotationToGradientTransform,
  rotationFromGradientTransform,
} from '../../src/color/GradientPanel';

describe('rotationToGradientTransform', () => {
  it('returns undefined for 0° (axis-aligned, transform omitted)', () => {
    expect(rotationToGradientTransform(0)).toBeUndefined();
    expect(rotationToGradientTransform(360)).toBeUndefined();
    expect(rotationToGradientTransform(-360)).toBeUndefined();
  });

  it('builds a 90° centre-pivot rotation matrix', () => {
    const t = rotationToGradientTransform(90)!;
    // cos90≈0, sin90=1 → [0, -1, 1, 1, 0, 0] about the normalized centre (0.5,0.5).
    const want = [0, -1, 1, 1, 0, 0];
    for (let i = 0; i < 6; i++) expect(t[i]).toBeCloseTo(want[i]!, 6);
  });

  it('round-trips a rotation through transform → degrees', () => {
    for (const deg of [15, 45, 90, 135, 200, 315]) {
      const t = rotationToGradientTransform(deg);
      expect(rotationFromGradientTransform(t)).toBe(deg);
    }
  });

  it('reads 0° back from an absent transform', () => {
    expect(rotationFromGradientTransform(undefined)).toBe(0);
  });
});
