import { describe, it, expect } from 'vitest';
import { mapAffinePoint, transformAffine } from '@repo/engine/geometry';
import { parseTransformGeometry } from '@repo/engine/nodes';
import { convertTransform } from '@/features/figma-import/convertTransform';

describe('convertTransform', () => {
  it('returns all zeros when both inputs are undefined', () => {
    expect(convertTransform(undefined, undefined)).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rotation: 0,
    });
  });

  it('extracts position and size from identity matrix', () => {
    const matrix = { m00: 1, m01: 0, m02: 100, m10: 0, m11: 1, m12: 200 };
    const size = { x: 300, y: 150 };

    const result = convertTransform(matrix, size);
    expect(result).toEqual({
      x: 100,
      y: 200,
      width: 300,
      height: 150,
      rotation: 0,
    });
    expect(result.flipHorizontal).toBeFalsy();
  });

  it.each([
    { m00: 1, m01: 0.6, m02: 25, m10: 0, m11: 0.8, m12: 65 },
    { m00: -0.8, m01: 0, m02: 375, m10: -0.6, m11: 1, m12: 25 },
    { m00: 1, m01: -0.6, m02: 0, m10: 0, m11: 0.8, m12: 0 },
  ])('preserves all four corners of a skewed layer %o', (matrix) => {
    const size = { x: 120, y: 100 };
    const imported = transformAffine(convertTransform(matrix, size));
    for (const x of [0, size.x]) {
      for (const y of [0, size.y]) {
        const point = mapAffinePoint(imported, { x, y });
        expect(point.x).toBeCloseTo(
          matrix.m00 * x + matrix.m01 * y + matrix.m02,
          3,
        );
        expect(point.y).toBeCloseTo(
          matrix.m10 * x + matrix.m11 * y + matrix.m12,
          3,
        );
      }
    }
  });

  it.each([1, -1])('keeps nearly singular layers (sign %i)', (sign) => {
    const matrix = {
      m00: 1,
      m01: 1,
      m02: 0,
      m10: 0,
      m11: sign * 1e-13,
      m12: 0,
    };
    const size = { x: 120, y: 100 };
    const near = convertTransform(matrix, size);
    expect(parseTransformGeometry(near, 'complete').ok).toBe(true);
    expect(near.skew).toBeUndefined();
    expect(Boolean(near.flipHorizontal)).toBe(sign < 0);

    const valid = convertTransform({ ...matrix, m11: sign * 1e-9 }, size);
    expect(parseTransformGeometry(valid, 'complete').ok).toBe(true);
    expect(valid.skew).toBeCloseTo(sign * 90, 6);
  });

  it.each([
    { m00: 1, m01: 1e-8, m02: 0, m10: 0, m11: 1, m12: 0 },
    // 30 degrees, with m11 one float32 step above m00.
    {
      m00: 0.8660253882408142,
      m01: -0.5,
      m02: 0,
      m10: 0.5,
      m11: 0.866025447845459,
      m12: 0,
    },
  ])('does not import float32 rounding as skew %o', (matrix) => {
    const result = convertTransform(matrix, { x: 120, y: 100 });
    expect(result.skew).toBeUndefined();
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
    // Center-based: cx = cos·40 + sin·30 + 10 = 59.64 → x = 19.64;
    //               cy = -sin·40 + cos·30 + 20 = 25.98 → y = -4.02.
    expect(result.x).toBeCloseTo(19.64, 1);
    expect(result.y).toBeCloseTo(-4.02, 1);
  });

  it('positions a 180-rotated node by its center, not its mapped origin', () => {
    // Figma's matrix maps the LOCAL origin (top-left corner) to m02/m12. Under a
    // 180° rotation that corner becomes the visual bottom-right, so m02/m12 is NOT
    // the top-left. The engine places the node's CENTER at (x+w/2, y+h/2) and
    // rotates around it, so x/y must come from where the local center maps.
    const matrix = { m00: -1, m01: 0, m02: 331, m10: 0, m11: -1, m12: 725 };
    const result = convertTransform(matrix, { x: 24, y: 24 });
    expect(Math.abs(result.rotation)).toBe(180);
    expect(result.flipHorizontal).toBeFalsy();
    expect(result.x).toBe(307); // center maps to 319 → 319 - 12
    expect(result.y).toBe(701); // center maps to 713 → 713 - 12
  });

  it('handles missing matrix with size only', () => {
    expect(convertTransform(undefined, { x: 100, y: 50 })).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      rotation: 0,
    });
  });

  it('handles missing size with matrix only', () => {
    const matrix = { m00: 1, m01: 0, m02: 42, m10: 0, m11: 1, m12: 84 };

    expect(convertTransform(matrix, undefined)).toEqual({
      x: 42,
      y: 84,
      width: 0,
      height: 0,
      rotation: 0,
    });
  });

  it('decodes a horizontal mirror (det < 0) into flipHorizontal + corrected rotation', () => {
    // reflectX with no rotation: linear part | -1 0 ; 0 1 |. det = -1 < 0.
    // The OLD atan2(m10, m00) would have read this as a 180° rotation (wrong).
    const matrix = { m00: -1, m01: 0, m02: 200, m10: 0, m11: 1, m12: 100 };
    const result = convertTransform(matrix, { x: 100, y: 50 });
    expect(result.flipHorizontal).toBe(true);
    expect(result.rotation).toBe(0);
    // Center still maps correctly under a mirror: cx = -50 + 200 = 150 → x = 100;
    // cy = 25 + 100 = 125 → y = 100.
    expect(result.x).toBe(100);
    expect(result.y).toBe(100);
    expect(result.width).toBe(100);
    expect(result.height).toBe(50);
  });

  it('decodes a vertical-flip matrix as flipHorizontal + -180° (the engine has no flipVertical bit)', () => {
    // reflectY = | 1 0 ; 0 -1 |. det = -1 < 0. render-core composes a vertical
    // flip as flipHorizontal ∘ rotation(180°), so it must land as flipH + 180°.
    const matrix = { m00: 1, m01: 0, m02: 200, m10: 0, m11: -1, m12: 100 };
    const result = convertTransform(matrix, { x: 100, y: 50 });
    expect(result.flipHorizontal).toBe(true);
    expect(result.rotation).toBe(-180);
    expect(result.x).toBe(200);
    expect(result.y).toBe(50);
  });

  it('decodes horizontal mirror composed with a 90° rotation', () => {
    // R(90)·reflectX = | 0 -1 ; -1 0 |. det = -1 < 0 → flipH + rotation 90°.
    const matrix = { m00: 0, m01: -1, m02: 0, m10: -1, m11: 0, m12: 0 };
    const result = convertTransform(matrix, { x: 100, y: 50 });
    expect(result.flipHorizontal).toBe(true);
    expect(result.rotation).toBe(90);
  });
});
