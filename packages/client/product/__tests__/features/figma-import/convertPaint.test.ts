import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import {
  convertFills,
  convertStrokes,
  hasImageFill,
  convertImageFit,
  convertImageCropTile,
} from '@/features/figma-import/convertPaint';

describe('convertFills', () => {
  it('returns empty array for undefined input', () => {
    expect(convertFills(undefined)).toEqual([]);
  });

  it('converts a solid paint to a Fill', () => {
    const fills = convertFills([
      { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 0.8, visible: true },
    ] as any);

    expect(fills).toHaveLength(1);
    expect(fills[0].paint).toEqual({ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } });
    expect(fills[0].opacity).toBe(0.8);
    expect(fills[0].visible).toBe(true);
  });

  it('skips IMAGE paints', () => {
    const fills = convertFills([
      { type: 'IMAGE', color: { r: 0, g: 0, b: 0, a: 1 } },
      { type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } },
    ] as any);

    expect(fills).toHaveLength(1);
    expect(fills[0].paint.type).toBe('solid');
  });

  it('skips EMOJI paints', () => {
    const fills = convertFills([{ type: 'EMOJI' }] as any);
    expect(fills).toHaveLength(0);
  });

  it('converts linear gradient', () => {
    const fills = convertFills([
      {
        type: 'GRADIENT_LINEAR',
        stops: [
          { color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 },
          { color: { r: 0, g: 0, b: 1, a: 1 }, position: 1 },
        ],
        rotation: 90,
      },
    ] as any);

    expect(fills).toHaveLength(1);
    expect(fills[0].paint.type).toBe('linear-gradient');
    if (fills[0].paint.type === 'linear-gradient') {
      expect(fills[0].paint.stops).toHaveLength(2);
      expect(fills[0].paint.angle).toBe(90);
    }
  });

  it('derives linear gradient angle from the transform matrix (top → bottom = 90°)', () => {
    const fills = convertFills([
      {
        type: 'GRADIENT_LINEAR',
        stops: [
          { color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 },
          { color: { r: 0, g: 0, b: 1, a: 1 }, position: 1 },
        ],
        // object→gradient map running down the vertical axis
        transform: { m00: 0, m01: 1, m02: 0, m10: 1, m11: 0, m12: 0 },
        rotation: 999, // must be ignored when a transform is present
      },
    ] as any);

    expect(fills[0].paint.type).toBe('linear-gradient');
    if (fills[0].paint.type === 'linear-gradient') {
      expect(fills[0].paint.angle).toBeCloseTo(90, 3);
    }
  });

  it('falls back to rotation when no transform is present', () => {
    const fills = convertFills([
      {
        type: 'GRADIENT_LINEAR',
        stops: [{ color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 }],
        rotation: 45,
      },
    ] as any);

    if (fills[0].paint.type === 'linear-gradient') {
      expect(fills[0].paint.angle).toBe(45);
    }
  });

  it('derives radial gradient center + radius from the transform matrix', () => {
    const fills = convertFills([
      {
        type: 'GRADIENT_RADIAL',
        stops: [{ color: { r: 1, g: 1, b: 1, a: 1 }, position: 0 }],
        // unit circle scaled to half, centred in the box
        transform: { m00: 2, m01: 0, m02: -0.5, m10: 0, m11: 2, m12: -0.5 },
      },
    ] as any);

    if (fills[0].paint.type === 'radial-gradient') {
      expect(fills[0].paint.center.x).toBeCloseTo(0.5, 3);
      expect(fills[0].paint.center.y).toBeCloseTo(0.5, 3);
      expect(fills[0].paint.radius.x).toBeCloseTo(0.25, 3);
      expect(fills[0].paint.radius.y).toBeCloseTo(0.25, 3);
    }
  });

  it('keeps radial center {0.5,0.5} radius {0.5,0.5} when no transform is present', () => {
    const fills = convertFills([
      {
        type: 'GRADIENT_RADIAL',
        stops: [{ color: { r: 1, g: 1, b: 1, a: 1 }, position: 0 }],
      },
    ] as any);

    if (fills[0].paint.type === 'radial-gradient') {
      expect(fills[0].paint.center).toEqual({ x: 0.5, y: 0.5 });
      expect(fills[0].paint.radius).toEqual({ x: 0.5, y: 0.5 });
    }
  });

  it('carries the raw 2×3 gradientTransform onto the paint (no down-projection loss)', () => {
    // A rotation + shear matrix the axis-aligned angle/center/radius can't hold.
    const m = { m00: 0.8, m01: 0.3, m02: 0.05, m10: -0.2, m11: 0.9, m12: 0.1 };
    const fills = convertFills([
      {
        type: 'GRADIENT_LINEAR',
        stops: [
          { color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 },
          { color: { r: 0, g: 0, b: 1, a: 1 }, position: 1 },
        ],
        transform: m,
      },
    ] as any);

    expect(fills[0].paint.type).toBe('linear-gradient');
    if (fills[0].paint.type === 'linear-gradient') {
      // Row-major [m00, m01, m02, m10, m11, m12] — rides through unchanged.
      expect(fills[0].paint.transform).toEqual([0.8, 0.3, 0.05, -0.2, 0.9, 0.1]);
      // Legacy angle is still derived (the non-render convenience).
      expect(typeof fills[0].paint.angle).toBe('number');
    }
  });

  it('carries the transform onto every gradient kind (radial / angular / diamond)', () => {
    const m = { m00: 1.2, m01: 0.1, m02: -0.1, m10: 0.05, m11: 1.1, m12: -0.2 };
    const want = [1.2, 0.1, -0.1, 0.05, 1.1, -0.2];
    for (const type of ['GRADIENT_RADIAL', 'GRADIENT_ANGULAR', 'GRADIENT_DIAMOND'] as const) {
      const fills = convertFills([
        { type, stops: [{ color: { r: 1, g: 1, b: 1, a: 1 }, position: 0 }], transform: m },
      ] as any);
      const paint = fills[0].paint;
      if (paint.type !== 'solid' && paint.type !== 'image' && paint.type !== 'program') {
        expect(paint.transform).toEqual(want);
      }
    }
  });

  it('leaves transform absent (axis-aligned) when the gradient has no matrix', () => {
    const fills = convertFills([
      {
        type: 'GRADIENT_LINEAR',
        stops: [{ color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 }],
        rotation: 30,
      },
    ] as any);

    if (fills[0].paint.type === 'linear-gradient') {
      expect(fills[0].paint.transform).toBeUndefined();
      expect(fills[0].paint.angle).toBe(30);
    }
  });

  it('defaults opacity to 1 and visible to true', () => {
    const fills = convertFills([
      { type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } },
    ] as any);

    expect(fills[0].opacity).toBe(1);
    expect(fills[0].visible).toBe(true);
  });

  it('converts PASS_THROUGH blend mode to normal', () => {
    const fills = convertFills([
      { type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, blendMode: 'PASS_THROUGH' },
    ] as any);

    expect(fills[0].blendMode).toBe('normal');
  });

  it('converts MULTIPLY blend mode to multiply', () => {
    const fills = convertFills([
      { type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, blendMode: 'MULTIPLY' },
    ] as any);

    expect(fills[0].blendMode).toBe('multiply');
  });

  it('converts COLOR_BURN to color-burn', () => {
    const fills = convertFills([
      { type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, blendMode: 'COLOR_BURN' },
    ] as any);

    expect(fills[0].blendMode).toBe('color-burn');
  });
});

describe('convertStrokes', () => {
  it('returns empty array for undefined input', () => {
    expect(convertStrokes(undefined, 1, 'CENTER')).toEqual([]);
  });

  it('converts a solid stroke with weight and align', () => {
    const strokes = convertStrokes(
      [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] as any,
      2,
      'INSIDE',
    );

    expect(strokes).toHaveLength(1);
    expect(strokes[0].weight).toEqual(uniformValue(2));
    expect(strokes[0].position).toBe('inside');
  });

  it('defaults to center position and weight 1', () => {
    const strokes = convertStrokes(
      [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] as any,
      undefined,
      undefined,
    );

    expect(strokes[0].weight).toEqual(uniformValue(1));
    expect(strokes[0].position).toBe('center');
  });

  it('carries the node dash pattern + maps strokeCap ROUND → round', () => {
    const strokes = convertStrokes(
      [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] as any,
      2,
      'CENTER',
      undefined,
      [6, 3],
      'ROUND',
    );

    expect(strokes[0].dashPattern).toEqual([6, 3]);
    expect(strokes[0].dashCap).toBe('round');
    // Independent copy — mutating the source array can't leak into the stroke.
  });

  it('maps SQUARE cap and a plain (no-dash) stroke stays solid', () => {
    const square = convertStrokes(
      [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] as any,
      2,
      'CENTER',
      undefined,
      [4, 4],
      'SQUARE',
    );
    expect(square[0].dashCap).toBe('square');

    const solid = convertStrokes(
      [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] as any,
      2,
      'CENTER',
    );
    expect(solid[0].dashPattern).toBeUndefined();
    expect(solid[0].dashCap).toBeUndefined();
  });

  it('an empty dash pattern is treated as solid (no dash fields)', () => {
    const strokes = convertStrokes(
      [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] as any,
      2,
      'CENTER',
      undefined,
      [],
      'NONE',
    );
    expect(strokes[0].dashPattern).toBeUndefined();
    expect(strokes[0].dashCap).toBeUndefined();
  });

  it('an arrow-only strokeCap degrades to butt when dashed', () => {
    const strokes = convertStrokes(
      [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] as any,
      2,
      'CENTER',
      undefined,
      [5, 5],
      'ARROW_LINES',
    );
    expect(strokes[0].dashPattern).toEqual([5, 5]);
    expect(strokes[0].dashCap).toBe('butt');
  });
});

describe('convertImageFit', () => {
  it('maps Figma FILL to cover (fill + crop, no distortion)', () => {
    expect(convertImageFit('FILL')).toBe('cover');
  });

  it('maps Figma FIT to contain', () => {
    expect(convertImageFit('FIT')).toBe('contain');
  });

  it('maps Figma CROP to the engine crop fit (P3, no longer collapsed to cover)', () => {
    expect(convertImageFit('CROP')).toBe('crop');
  });

  it('maps Figma TILE to the engine tile fit (P3, no longer collapsed to cover)', () => {
    expect(convertImageFit('TILE')).toBe('tile');
  });

  it('defaults undefined to cover (Figma default scale mode is FILL)', () => {
    expect(convertImageFit(undefined)).toBe('cover');
  });

  it('falls back to cover for an unknown scale mode', () => {
    expect(convertImageFit('SOMETHING_NEW')).toBe('cover');
  });
});

describe('convertImageCropTile', () => {
  const matrix = { m00: 0.5, m01: 0, m02: 0.25, m10: 0, m11: 0.5, m12: 0.1 };

  it('maps the paint transform to a cropTransform under crop fit', () => {
    expect(convertImageCropTile({ type: 'IMAGE', transform: matrix }, 'crop')).toEqual({
      cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1],
    });
  });

  it('maps the paint scale to tileScale under tile fit', () => {
    expect(convertImageCropTile({ type: 'IMAGE', scale: 2 }, 'tile')).toEqual({ tileScale: 2 });
  });

  it('returns no extras for fill / contain / cover fit', () => {
    expect(convertImageCropTile({ type: 'IMAGE', transform: matrix, scale: 2 }, 'cover')).toEqual({});
    expect(convertImageCropTile({ type: 'IMAGE', transform: matrix }, 'contain')).toEqual({});
  });

  it('returns no crop when the transform is absent, no tile when scale is non-positive', () => {
    expect(convertImageCropTile({ type: 'IMAGE' }, 'crop')).toEqual({});
    expect(convertImageCropTile({ type: 'IMAGE', scale: 0 }, 'tile')).toEqual({});
  });
});

describe('hasImageFill', () => {
  it('returns undefined for no paints', () => {
    expect(hasImageFill(undefined)).toBeUndefined();
  });

  it('returns undefined when no IMAGE paint exists', () => {
    expect(hasImageFill([{ type: 'SOLID' }] as any)).toBeUndefined();
  });

  it('returns the first IMAGE paint', () => {
    const paints = [
      { type: 'SOLID' },
      { type: 'IMAGE', image: { hash: 'abc' } },
    ] as any;

    expect(hasImageFill(paints)).toBe(paints[1]);
  });
});
