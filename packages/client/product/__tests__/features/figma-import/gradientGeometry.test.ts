import { describe, it, expect } from 'vitest';
import type { FigmaMatrix } from '@/features/figma-import/parseFigFile';
import {
  invert2x3,
  apply2x3,
  linearAngleFromTransform,
  radialGeometryFromTransform,
  angularGeometryFromTransform,
} from '@/features/figma-import/gradientGeometry';

const IDENTITY: FigmaMatrix = {
  m00: 1,
  m01: 0,
  m02: 0,
  m10: 0,
  m11: 1,
  m12: 0,
};

// Maps object-x → gradient-y and object-y → gradient-x, i.e. a gradient running
// down the object's vertical axis (top → bottom).
const TOP_TO_BOTTOM: FigmaMatrix = {
  m00: 0,
  m01: 1,
  m02: 0,
  m10: 1,
  m11: 0,
  m12: 0,
};

describe('invert2x3 / apply2x3', () => {
  it('inverts the identity to itself', () => {
    const inv = invert2x3(IDENTITY)!;
    expect(inv).not.toBeNull();
    const p = apply2x3(inv, 0.3, 0.7);
    expect(p.x).toBeCloseTo(0.3, 6);
    expect(p.y).toBeCloseTo(0.7, 6);
  });

  it('round-trips a point through a matrix and its inverse', () => {
    const m: FigmaMatrix = {
      m00: 2,
      m01: 0.5,
      m02: 0.1,
      m10: -0.3,
      m11: 1.5,
      m12: -0.2,
    };
    const inv = invert2x3(m)!;
    const forward = apply2x3(m, 0.4, 0.9);
    const back = apply2x3(inv, forward.x, forward.y);
    expect(back.x).toBeCloseTo(0.4, 6);
    expect(back.y).toBeCloseTo(0.9, 6);
  });

  it('returns null for a singular (non-invertible) matrix', () => {
    const singular: FigmaMatrix = {
      m00: 0,
      m01: 0,
      m02: 0,
      m10: 0,
      m11: 0,
      m12: 0,
    };
    expect(invert2x3(singular)).toBeNull();
  });
});

describe('linearAngleFromTransform', () => {
  it('returns 0° for the identity (left → right)', () => {
    expect(linearAngleFromTransform(IDENTITY)).toBeCloseTo(0, 4);
  });

  it('returns 90° for a top → bottom transform', () => {
    expect(linearAngleFromTransform(TOP_TO_BOTTOM)).toBeCloseTo(90, 4);
  });

  it('reflects a 180° (right → left) transform', () => {
    const rightToLeft: FigmaMatrix = {
      m00: -1,
      m01: 0,
      m02: 1,
      m10: 0,
      m11: 1,
      m12: 0,
    };
    expect(Math.abs(linearAngleFromTransform(rightToLeft))).toBeCloseTo(180, 4);
  });
});

describe('radialGeometryFromTransform', () => {
  it('returns center {0.5,0.5} radius {0.5,0.5} for the identity', () => {
    const { center, radius } = radialGeometryFromTransform(IDENTITY);
    expect(center.x).toBeCloseTo(0.5, 4);
    expect(center.y).toBeCloseTo(0.5, 4);
    expect(radius.x).toBeCloseTo(0.5, 4);
    expect(radius.y).toBeCloseTo(0.5, 4);
  });

  it('moves the center when the transform translates the gradient', () => {
    // Gradient unit space scaled to half and shifted so its centre lands at the
    // object's top-left quadrant.
    const m: FigmaMatrix = {
      m00: 2,
      m01: 0,
      m02: -0.5,
      m10: 0,
      m11: 2,
      m12: -0.5,
    };
    const { center, radius } = radialGeometryFromTransform(m);
    expect(center.x).toBeCloseTo(0.5, 4);
    expect(center.y).toBeCloseTo(0.5, 4);
    // Half the unit circle in object space → radius 0.25 per axis.
    expect(radius.x).toBeCloseTo(0.25, 4);
    expect(radius.y).toBeCloseTo(0.25, 4);
  });
});

describe('angularGeometryFromTransform', () => {
  it('returns center {0.5,0.5} angle 0 for the identity', () => {
    const { center, angle } = angularGeometryFromTransform(IDENTITY);
    expect(center.x).toBeCloseTo(0.5, 4);
    expect(center.y).toBeCloseTo(0.5, 4);
    expect(angle).toBeCloseTo(0, 4);
  });
});
