import { describe, it, expect } from 'vitest';
import {
  IMAGE_ADJUSTMENT_KEYS,
  adjustmentsAreNeutral,
  cropIsIdentity,
  IDENTITY_CROP,
  type ImageAdjustments,
} from '../src/image';

const neutral: ImageAdjustments = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
};

describe('image adjustments vocabulary', () => {
  it('has exactly seven tone keys', () => {
    expect(IMAGE_ADJUSTMENT_KEYS).toHaveLength(7);
    expect(new Set(IMAGE_ADJUSTMENT_KEYS).size).toBe(7);
  });

  it('adjustmentsAreNeutral: absent / all-zero → true, any non-zero → false', () => {
    expect(adjustmentsAreNeutral(undefined)).toBe(true);
    expect(adjustmentsAreNeutral(neutral)).toBe(true);
    expect(adjustmentsAreNeutral({ ...neutral, exposure: 0.2 })).toBe(false);
  });

  it('cropIsIdentity recognizes the identity crop', () => {
    expect(cropIsIdentity(IDENTITY_CROP)).toBe(true);
    expect(cropIsIdentity([0.5, 0, 0.25, 0, 0.5, 0.25])).toBe(false);
  });
});
