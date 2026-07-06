/// <reference types="@figma/plugin-typings" />
import { describe, it, expect } from 'vitest';
import { angleToGradientTransform, gradientTransformToAngle } from '../../../src/convert/figma/gradientTransform';

/** Apply the transform's first row to a point → the gradient parameter u(x, y). */
const u = (m: Transform, x: number, y: number): number => m[0][0] * x + m[0][1] * y + m[0][2];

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
  it.each([0, 90, 180, 270])('recovers the angle from angleToGradientTransform(%i)', (a) => {
    // Round-trip: float noise + 0/360 wrap → tolerant compare to 1 decimal place.
    expect(gradientTransformToAngle(angleToGradientTransform(a))).toBeCloseTo(a, 1);
  });

  it('normalizes into [0, 360): 0° round-trips to ~0, not 360', () => {
    expect(gradientTransformToAngle(angleToGradientTransform(0))).toBeCloseTo(0, 1);
  });
});
