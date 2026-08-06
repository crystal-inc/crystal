import { describe, expect, it } from 'vitest';
import {
  invertAffine,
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
