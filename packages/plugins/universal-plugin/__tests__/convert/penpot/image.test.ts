import { describe, it, expect } from 'vitest';
import {
  assertPenpotCanTakeAdjustments,
  neutralScaleModeToPenpot,
  PENPOT_SUPPORTS_IMAGE_ADJUSTMENTS,
} from '../../../src/convert/penpot/image';
import { Unavailable } from '../../../src/errors';
import type { ImageAdjustments } from '../../../src/image';

const neutral: ImageAdjustments = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
};

describe('penpot image honesty (never silent)', () => {
  it('penpot has no tone filters', () => {
    expect(PENPOT_SUPPORTS_IMAGE_ADJUSTMENTS).toBe(false);
  });

  it('a neutral / absent adjust passes; a non-neutral adjust throws Unavailable', () => {
    expect(() => assertPenpotCanTakeAdjustments(undefined)).not.toThrow();
    expect(() => assertPenpotCanTakeAdjustments(neutral)).not.toThrow();
    expect(() =>
      assertPenpotCanTakeAdjustments({ ...neutral, contrast: 0.3 }),
    ).toThrow(Unavailable);
  });

  it('scale modes degrade to keepAspectRatio, reporting inexact maps', () => {
    expect(neutralScaleModeToPenpot('fill')).toEqual({
      keepAspectRatio: false,
      exact: true,
    });
    expect(neutralScaleModeToPenpot('contain')).toEqual({
      keepAspectRatio: true,
      exact: true,
    });
    // cover / crop / tile have no faithful penpot equivalent → keep-aspect + reported loss.
    for (const mode of ['cover', 'crop', 'tile'] as const) {
      expect(neutralScaleModeToPenpot(mode)).toEqual({
        keepAspectRatio: true,
        exact: false,
      });
    }
  });
});
