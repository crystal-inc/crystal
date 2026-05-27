import { describe, it, expect } from 'vitest';
import { SDF_PXRANGE, MSDF_GLYPH_SIZE } from '../../../../src/shapes/text/msdf';

describe('msdf module constants', () => {
  it('pins SDF_PXRANGE = 4 (consumed by the SDF worker bake + PixiJS SdfShader uDistance)', () => {
    expect(SDF_PXRANGE).toBe(4);
  });
  it('pins MSDF_GLYPH_SIZE = 64 px (default tile size for the SDF worker bake)', () => {
    expect(MSDF_GLYPH_SIZE).toBe(64);
  });
});
