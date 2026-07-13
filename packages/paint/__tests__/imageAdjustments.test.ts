import { describe, expect, it } from 'vitest';
import {
  IMAGE_ADJUSTMENT_ORDER,
  NEUTRAL_IMAGE_ADJUSTMENTS,
  clampImageAdjustments,
  imageAdjustmentsAreNeutral,
  type ImageAdjustments,
} from '../src';

describe('ImageAdjustments', () => {
  it('NEUTRAL is all zeros for every ordered field', () => {
    for (const k of IMAGE_ADJUSTMENT_ORDER) {
      expect(NEUTRAL_IMAGE_ADJUSTMENTS[k]).toBe(0);
    }
  });

  it('wire order has exactly the 7 Figma-parity fields in the fixed order', () => {
    expect([...IMAGE_ADJUSTMENT_ORDER]).toEqual([
      'exposure',
      'contrast',
      'saturation',
      'temperature',
      'tint',
      'highlights',
      'shadows',
    ]);
  });

  it('imageAdjustmentsAreNeutral: neutral / undefined / null are all neutral', () => {
    expect(imageAdjustmentsAreNeutral(NEUTRAL_IMAGE_ADJUSTMENTS)).toBe(true);
    expect(imageAdjustmentsAreNeutral({ ...NEUTRAL_IMAGE_ADJUSTMENTS })).toBe(true);
    expect(imageAdjustmentsAreNeutral(undefined)).toBe(true);
    expect(imageAdjustmentsAreNeutral(null)).toBe(true);
  });

  it('imageAdjustmentsAreNeutral: any non-zero field is non-neutral', () => {
    for (const k of IMAGE_ADJUSTMENT_ORDER) {
      const a: ImageAdjustments = { ...NEUTRAL_IMAGE_ADJUSTMENTS, [k]: 0.5 };
      expect(imageAdjustmentsAreNeutral(a)).toBe(false);
    }
  });

  it('clampImageAdjustments clamps to [-1, 1] and copies (round-trips a valid value)', () => {
    const over: ImageAdjustments = {
      exposure: 2,
      contrast: -3,
      saturation: 0.4,
      temperature: 1.5,
      tint: -1.2,
      highlights: 0,
      shadows: -0.9,
    };
    const clamped = clampImageAdjustments(over);
    expect(clamped).toEqual({
      exposure: 1,
      contrast: -1,
      saturation: 0.4,
      temperature: 1,
      tint: -1,
      highlights: 0,
      shadows: -0.9,
    });
    // Fresh object (no mutation of the input).
    expect(clamped).not.toBe(over);
    // A fully in-range value round-trips unchanged.
    const valid: ImageAdjustments = {
      exposure: 0.1,
      contrast: -0.2,
      saturation: 0.3,
      temperature: -0.4,
      tint: 0.5,
      highlights: -0.6,
      shadows: 0.7,
    };
    expect(clampImageAdjustments(valid)).toEqual(valid);
  });
});
