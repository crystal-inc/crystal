import { describe, expect, it } from 'vitest';
import { convertFills } from '@/features/web-import/convert/convertPaint';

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
