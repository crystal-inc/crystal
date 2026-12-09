/// <reference types="@figma/plugin-typings" />
import { describe, it, expect } from 'vitest';
import {
  angleToGradientTransform,
  gradientTransformToAngle,
  flatToFigmaTransform,
  figmaTransformToFlat,
} from '../../../src/convert/figma/gradientTransform';
import type { GradientTransform } from '../../../src/paint';

/** Apply the transform's first row to a point → the gradient parameter u(x, y). */
const u = (m: Transform, x: number, y: number): number =>
  m[0][0] * x + m[0][1] * y + m[0][2];

describe('angleToGradientTransform', () => {
  it('90° runs left→right: u(0, 0.5) ≈ 0, u(1, 0.5) ≈ 1', () => {
    const m = angleToGradientTransform(90);
    expect(u(m, 0, 0.5)).toBeCloseTo(0);
    expect(u(m, 1, 0.5)).toBeCloseTo(1);
  });

  it('0° runs bottom→top: u(0.5, 1) ≈ 0, u(0.5, 0) ≈ 1', () => {
    const m = angleToGradientTransform(0);
    expect(u(m, 0.5, 1)).toBeCloseTo(0);
    expect(u(m, 0.5, 0)).toBeCloseTo(1);
  });

  it('180° runs top→bottom: u(0.5, 0) ≈ 0, u(0.5, 1) ≈ 1', () => {
    const m = angleToGradientTransform(180);
    expect(u(m, 0.5, 0)).toBeCloseTo(0);
    expect(u(m, 0.5, 1)).toBeCloseTo(1);
  });

  it('270° runs right→left: u(1, 0.5) ≈ 0, u(0, 0.5) ≈ 1', () => {
    const m = angleToGradientTransform(270);
    expect(u(m, 1, 0.5)).toBeCloseTo(0);
    expect(u(m, 0, 0.5)).toBeCloseTo(1);
  });

  it('45° is monotonic up-right: u(1, 0) > u(0, 1)', () => {
    const m = angleToGradientTransform(45);
    // Corner values may fall outside [0,1] — that's the box-edge simplification, not a bug.
    expect(u(m, 1, 0)).toBeGreaterThan(u(m, 0, 1));
  });
});

describe('gradientTransformToAngle', () => {
  it.each([0, 90, 180, 270])(
    'recovers the angle from angleToGradientTransform(%i)',
    (a) => {
      // Round-trip: float noise + 0/360 wrap → tolerant compare to 1 decimal place.
      expect(gradientTransformToAngle(angleToGradientTransform(a))).toBeCloseTo(
        a,
        1,
      );
    },
  );

  it('normalizes into [0, 360): 0° round-trips to ~0, not 360', () => {
    expect(gradientTransformToAngle(angleToGradientTransform(0))).toBeCloseTo(
      0,
      1,
    );
  });
});

describe('flatToFigmaTransform / figmaTransformToFlat (pure reshape, lossless)', () => {
  const flat: GradientTransform = [0.8, 0.2, 0.05, -0.15, 0.9, 0.1];

  it('reshapes the neutral flat-6 to Figma nested 2×3 in row-major order', () => {
    expect(flatToFigmaTransform(flat)).toEqual([
      [0.8, 0.2, 0.05],
      [-0.15, 0.9, 0.1],
    ]);
  });

  it('round-trips flat → figma → flat identically', () => {
    expect(figmaTransformToFlat(flatToFigmaTransform(flat))).toEqual(flat);
  });

  it('the angle helper output IS a reshape of a flat transform (same convention)', () => {
    // angleToGradientTransform(90) reshaped-back is a valid flat transform whose
    // recovered angle is still 90 — the two representations agree.
    const t = angleToGradientTransform(90);
    const backAndForth = flatToFigmaTransform(figmaTransformToFlat(t));
    expect(gradientTransformToAngle(backAndForth)).toBeCloseTo(90, 1);
  });
});
