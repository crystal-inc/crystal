import { describe, it, expect } from 'vitest';
import { BLEND_OPTIONS } from '@/features/editor/core/constants/blendOptions';

describe('BLEND_OPTIONS', () => {
  it('exposes the now-render-core-wired Linear Burn blend mode', () => {
    const linearBurn = BLEND_OPTIONS.find((o) => o.value === 'linear-burn');
    expect(linearBurn).toEqual({ value: 'linear-burn', label: 'Linear Burn' });
  });

  it('keeps every one of the 16 CSS blend modes selectable', () => {
    const cssModes = [
      'normal',
      'multiply',
      'screen',
      'overlay',
      'darken',
      'lighten',
      'color-dodge',
      'color-burn',
      'hard-light',
      'soft-light',
      'difference',
      'exclusion',
      'hue',
      'saturation',
      'color',
      'luminosity',
    ];
    for (const value of cssModes) {
      expect(BLEND_OPTIONS.some((o) => o.value === value)).toBe(true);
    }
  });
});
