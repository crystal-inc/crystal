import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  getTextFallbackRegistered: () => ({ family: 'Noto Sans Arabic' }),
}));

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
    ).toBe('italic 700 16px "Inter", "Noto Sans Arabic", sans-serif');
  });

  it('omits italic prefix for normal runs', () => {
    expect(
      buildCanvasFontString({
        fontStyle: 'normal',
        fontWeight: 400,
        fontSize: 16,
        fontFamily: 'Inter',
      }),
    ).toBe('400 16px "Inter", "Noto Sans Arabic", sans-serif');
  });

  it('appends the registry-selected fallback for content families', () => {
    expect(
      buildCanvasFontString({ fontStyle: 'normal', fontWeight: 500, fontSize: 14, fontFamily: 'Manrope' }),
    ).toBe('500 14px "Manrope", "Noto Sans Arabic", sans-serif');
  });
});

describe('fontFamilyWithFallback', () => {
  it('quotes the family and adds the one selected fallback', () => {
    expect(fontFamilyWithFallback('Lexend Deca')).toBe(
      '"Lexend Deca", "Noto Sans Arabic", sans-serif',
    );
  });
  it('does not duplicate the selected fallback', () => {
    expect(fontFamilyWithFallback('Noto Sans Arabic')).toBe('"Noto Sans Arabic", sans-serif');
  });
});
