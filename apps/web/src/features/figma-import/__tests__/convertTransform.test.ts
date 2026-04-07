import { describe, it, expect } from 'vitest';
import { convertTransform } from '../convertTransform';

describe('convertTransform', () => {
  it('returns all zeros when both inputs are undefined', () => {
    expect(convertTransform(undefined, undefined)).toEqual({
      x: 0, y: 0, width: 0, height: 0, rotation: 0,
    });
  });

  it('extracts position and size from identity matrix', () => {
    const matrix = { m00: 1, m01: 0, m02: 100, m10: 0, m11: 1, m12: 200 };
    const size = { x: 300, y: 150 };

    expect(convertTransform(matrix, size)).toEqual({
      x: 100, y: 200, width: 300, height: 150, rotation: 0,
    });
  });

  it('computes ~45 degree rotation', () => {
    const angle = 45 * (Math.PI / 180);
    const matrix = {
      m00: Math.cos(angle),
      m01: -Math.sin(angle),
      m02: 0,
      m10: Math.sin(angle),
      m11: Math.cos(angle),
      m12: 0,
    };

    const result = convertTransform(matrix, { x: 50, y: 50 });
    expect(result.rotation).toBe(45);
  });

  it('computes negative rotation', () => {
    const angle = -30 * (Math.PI / 180);
    const matrix = {
      m00: Math.cos(angle),
      m01: -Math.sin(angle),
      m02: 10,
      m10: Math.sin(angle),
      m11: Math.cos(angle),
      m12: 20,
    };

    const result = convertTransform(matrix, { x: 80, y: 60 });
    expect(result.rotation).toBe(-30);
    expect(result.x).toBe(10);
    expect(result.y).toBe(20);
  });

  it('handles missing matrix with size only', () => {
    expect(convertTransform(undefined, { x: 100, y: 50 })).toEqual({
      x: 0, y: 0, width: 100, height: 50, rotation: 0,
    });
  });

  it('handles missing size with matrix only', () => {
    const matrix = { m00: 1, m01: 0, m02: 42, m10: 0, m11: 1, m12: 84 };

    expect(convertTransform(matrix, undefined)).toEqual({
      x: 42, y: 84, width: 0, height: 0, rotation: 0,
    });
  });
});
