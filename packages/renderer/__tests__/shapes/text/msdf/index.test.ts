import { describe, it, expect } from 'vitest';
import { SDF_PXRANGE, MSDF_GLYPH_SIZE } from '../../../../src/shapes/text/msdf';

describe('msdf module constants', () => {
  it('pins SDF_PXRANGE = 4 (must match build-time generation in apps/web/scripts/generate-msdf-fonts.mjs)', () => {
    expect(SDF_PXRANGE).toBe(4);
  });
  it('pins MSDF_GLYPH_SIZE = 64 px (must match build-time generation)', () => {
    expect(MSDF_GLYPH_SIZE).toBe(64);
  });
});
