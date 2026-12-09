/// <reference types="@figma/plugin-typings" />
import { describe, it, expect } from 'vitest';
import {
  neutralCapToFigma,
  figmaCapToNeutral,
} from '../../../src/convert/figma/strokeDash';
import type { StrokeCap as NeutralStrokeCap } from '../../../src/stroke';

describe('figma dash cap mapping', () => {
  it('maps neutral caps to the Figma StrokeCap enum', () => {
    expect(neutralCapToFigma('butt')).toBe('NONE');
    expect(neutralCapToFigma('round')).toBe('ROUND');
    expect(neutralCapToFigma('square')).toBe('SQUARE');
  });

  it('round-trips the three neutral caps losslessly', () => {
    for (const cap of ['butt', 'round', 'square'] as NeutralStrokeCap[]) {
      expect(figmaCapToNeutral(neutralCapToFigma(cap))).toBe(cap);
    }
  });

  it("Figma arrow caps have no dash-cap equivalent → fall back to 'butt' (honest, not a throw)", () => {
    expect(figmaCapToNeutral('ARROW_LINES')).toBe('butt');
    expect(figmaCapToNeutral('ARROW_EQUILATERAL')).toBe('butt');
    expect(figmaCapToNeutral('NONE')).toBe('butt');
  });
});
