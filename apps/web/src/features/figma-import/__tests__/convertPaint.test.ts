import { describe, it, expect } from 'vitest';
import { convertFills, convertStrokes, hasImageFill } from '../convertPaint';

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
    expect(strokes[0].width).toBe(2);
    expect(strokes[0].position).toBe('inside');
  });

  it('defaults to center position and weight 1', () => {
    const strokes = convertStrokes(
      [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] as any,
      undefined,
      undefined,
    );

    expect(strokes[0].width).toBe(1);
    expect(strokes[0].position).toBe('center');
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
