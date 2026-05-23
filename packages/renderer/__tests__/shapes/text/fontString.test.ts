import { describe, it, expect } from 'vitest';
import { buildCanvasFontString, fontFamilyWithFallback } from '../../../src/shapes/text/fontString';

describe('buildCanvasFontString', () => {
  it('includes "italic " prefix for italic runs', () => {
    expect(
      buildCanvasFontString({
        fontStyle: 'italic',
        fontWeight: 700,
        fontSize: 16,
        fontFamily: 'Inter',
      }),
    ).toBe('italic 700 16px "Inter", sans-serif');
  });

  it('omits italic prefix for normal runs', () => {
    expect(
      buildCanvasFontString({
        fontStyle: 'normal',
        fontWeight: 400,
        fontSize: 16,
        fontFamily: 'Inter',
      }),
    ).toBe('400 16px "Inter", sans-serif');
  });

  it('appends an Inter + sans-serif fallback for non-Inter families', () => {
    expect(
      buildCanvasFontString({ fontStyle: 'normal', fontWeight: 500, fontSize: 14, fontFamily: 'Manrope' }),
    ).toBe('500 14px "Manrope", "Inter", sans-serif');
  });
});

describe('fontFamilyWithFallback', () => {
  it('quotes the family and adds Inter + sans-serif for non-Inter families', () => {
    expect(fontFamilyWithFallback('Lexend Deca')).toBe('"Lexend Deca", "Inter", sans-serif');
  });
  it('does not duplicate Inter', () => {
    expect(fontFamilyWithFallback('Inter')).toBe('"Inter", sans-serif');
  });
});
