import { describe, expect, it } from 'vitest';
import { convertEffects } from '@/features/web-import/convert/convertEffects';

describe('convertEffects', () => {
  it('maps a drop-shadow to an engine dropShadow effect', () => {
    const effects = convertEffects([
      { type: 'drop-shadow', color: { r: 0, g: 0, b: 0, a: 0.4 }, offset: { x: 0, y: 4 }, blur: 12, spread: 2 },
    ]);
    expect(effects).toEqual([
      {
        type: 'dropShadow',
        visible: true,
        color: { r: 0, g: 0, b: 0, a: 0.4 },
        offset: { x: 0, y: 4 },
        radius: 12,
        spread: 2,
      },
    ]);
  });

  it('maps an inner-shadow to an engine innerShadow effect', () => {
    const [effect] = convertEffects([
      { type: 'inner-shadow', color: { r: 1, g: 0, b: 0, a: 1 }, offset: { x: 1, y: 1 }, blur: 3, spread: 0 },
    ]);
    expect(effect?.type).toBe('innerShadow');
  });

  it('returns an empty array for undefined or empty input', () => {
    expect(convertEffects(undefined)).toEqual([]);
    expect(convertEffects([])).toEqual([]);
  });
});
