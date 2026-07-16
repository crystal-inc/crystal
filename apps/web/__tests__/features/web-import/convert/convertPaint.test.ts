import { describe, expect, it } from 'vitest';
import { uniformStrokeWeight } from '@repo/paint';
import { convertFills, convertStrokes, hasImageFill } from '@/features/web-import/convert/convertPaint';

describe('convertFills', () => {
  it('converts a solid fill to an engine fill with a solid paint', () => {
    const fills = convertFills([{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }]);
    expect(fills).toHaveLength(1);
    expect(fills[0]).toEqual({
      paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
      opacity: 1,
      visible: true,
    });
  });

  it('drops image fills (those are handled via the image component)', () => {
    const fills = convertFills([{ type: 'image', assetId: 'asset-1' }]);
    expect(fills).toEqual([]);
  });

  it('keeps solid fills and drops image fills when both are present', () => {
    const fills = convertFills([
      { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      { type: 'image', assetId: 'asset-1' },
    ]);
    expect(fills).toHaveLength(1);
    expect(fills[0].paint).toEqual({ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } });
  });

  it('returns an empty array for an empty fill list', () => {
    expect(convertFills([])).toEqual([]);
  });
});

describe('convertStrokes', () => {
  it('maps a captured border to an inside engine stroke', () => {
    const strokes = convertStrokes([{ color: { r: 0, g: 0.6, b: 0, a: 1 }, weight: 3 }]);
    expect(strokes).toEqual([
      {
        paint: { type: 'solid', color: { r: 0, g: 0.6, b: 0, a: 1 } },
        weight: uniformStrokeWeight(3),
        opacity: 1,
        position: 'inside',
        visible: true,
        blendMode: 'normal',
      },
    ]);
  });

  it('returns an empty array for undefined or empty input', () => {
    expect(convertStrokes(undefined)).toEqual([]);
    expect(convertStrokes([])).toEqual([]);
  });
});

describe('hasImageFill', () => {
  it('returns the image fill when one is present', () => {
    const imageFill = { type: 'image', assetId: 'asset-1' } as const;
    expect(hasImageFill([imageFill])).toEqual(imageFill);
  });

  it('finds the image fill among solid fills', () => {
    const imageFill = { type: 'image', assetId: 'asset-1' } as const;
    expect(
      hasImageFill([{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, imageFill]),
    ).toEqual(imageFill);
  });

  it('returns undefined when there is no image fill', () => {
    expect(hasImageFill([{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }])).toBeUndefined();
  });

  it('returns undefined for an empty fill list', () => {
    expect(hasImageFill([])).toBeUndefined();
  });
});
