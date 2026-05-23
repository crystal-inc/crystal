import { describe, it, expect } from 'vitest';
import { buildCanvasFontString } from '../../../src/shapes/text/fontString';

describe('buildCanvasFontString', () => {
  it('includes "italic " prefix for italic runs', () => {
    expect(
      buildCanvasFontString({
        fontStyle: 'italic',
        fontWeight: 700,
        fontSize: 16,
        fontFamily: 'Inter',
      }),
    ).toBe('italic 700 16px Inter');
  });

  it('omits italic prefix for normal runs', () => {
    expect(
      buildCanvasFontString({
        fontStyle: 'normal',
        fontWeight: 400,
        fontSize: 16,
        fontFamily: 'Inter',
      }),
    ).toBe('400 16px Inter');
  });
});
