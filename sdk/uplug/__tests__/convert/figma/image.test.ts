/// <reference types="@figma/plugin-typings" />
import { describe, it, expect } from 'vitest';
import {
  neutralAdjustmentsToFigma,
  figmaFiltersToNeutral,
  neutralScaleModeToFigma,
  cropToFigmaTransform,
} from '../../../src/convert/figma/image';
import type { ImageAdjustments } from '../../../src/image';

const adj: ImageAdjustments = {
  exposure: 0.2,
  contrast: -0.1,
  saturation: 0.3,
  temperature: 0.1,
  tint: -0.2,
  highlights: 0.4,
  shadows: -0.5,
};

describe('figma image tone / scale / crop mapping', () => {
  it('maps the neutral tone cluster 1:1 to Figma ImageFilters (round-trip)', () => {
    expect(figmaFiltersToNeutral(neutralAdjustmentsToFigma(adj))).toEqual(adj);
  });

  it('an absent/partial Figma filter reads back as zeros', () => {
    expect(figmaFiltersToNeutral(undefined)).toEqual({
      exposure: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      tint: 0,
      highlights: 0,
      shadows: 0,
    });
  });

  it('maps scale modes (contain = FIT, crop/tile native)', () => {
    expect(neutralScaleModeToFigma('fill')).toBe('FILL');
    expect(neutralScaleModeToFigma('contain')).toBe('FIT');
    expect(neutralScaleModeToFigma('crop')).toBe('CROP');
    expect(neutralScaleModeToFigma('tile')).toBe('TILE');
  });

  it('reshapes a crop 2×3 to Figma imageTransform 1:1', () => {
    expect(cropToFigmaTransform([0.5, 0, 0.25, 0, 0.5, 0.1])).toEqual([
      [0.5, 0, 0.25],
      [0, 0.5, 0.1],
    ]);
  });
});
