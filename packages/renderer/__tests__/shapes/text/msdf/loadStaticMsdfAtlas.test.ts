import { describe, it, expect } from 'vitest';
import { reshapeMsdfBmfontJson } from '../../../../src/shapes/text/msdf/loadStaticMsdfAtlas';

// Sample shape mirrors a trimmed msdf-bmfont-xml v2.8.0 output: a couple
// of glyphs + one kerning pair so the per-letter dict + kerning re-attach
// can both be asserted with one tiny fixture.
const SAMPLE_JSON = {
  pages: ['inter-regular.png'],
  chars: [
    {
      id: 72,
      char: 'H',
      width: 21,
      height: 27,
      xoffset: 1,
      yoffset: 6,
      xadvance: 23,
      x: 0,
      y: 0,
      page: 0,
    },
    {
      id: 105,
      char: 'i',
      width: 6,
      height: 27,
      xoffset: 2,
      yoffset: 6,
      xadvance: 9,
      x: 22,
      y: 0,
      page: 0,
    },
  ],
  info: { face: 'InterVariable', size: 32, padding: [2, 2, 2, 2] },
  common: { lineHeight: 39, base: 31, scaleW: 256, scaleH: 256 },
  distanceField: { fieldType: 'msdf', distanceRange: 4 },
  kernings: [{ first: 72, second: 105, amount: -1 }],
};

describe('reshapeMsdfBmfontJson', () => {
  it('reshapes pages array to PixiJS objects keyed by id + file', () => {
    const out = reshapeMsdfBmfontJson(SAMPLE_JSON);
    expect(out.pages).toEqual([{ id: 0, file: 'inter-regular.png' }]);
  });

  it('maps a MULTI-PAGE atlas to one entry per page (id === index) and keeps each char.page', () => {
    // Real-script Inter spans ~3-4 pages; the loader uses this mapping to
    // fetch every page PNG and PixiJS uses char.page to index the textures
    // array, so the id↔index alignment + per-char page must survive reshape.
    const multiPage = {
      ...SAMPLE_JSON,
      pages: ['inter-regular.0.png', 'inter-regular.1.png', 'inter-regular.2.png'],
      chars: [
        { ...SAMPLE_JSON.chars[0]!, page: 0 },
        { ...SAMPLE_JSON.chars[1]!, char: 'ж', id: 1078, page: 2 },
      ],
    };
    const out = reshapeMsdfBmfontJson(multiPage);
    expect(out.pages).toEqual([
      { id: 0, file: 'inter-regular.0.png' },
      { id: 1, file: 'inter-regular.1.png' },
      { id: 2, file: 'inter-regular.2.png' },
    ]);
    expect(out.chars.H!.page).toBe(0);
    expect(out.chars['ж']!.page).toBe(2);
  });

  it('reshapes the chars array into a dict keyed by letter', () => {
    const out = reshapeMsdfBmfontJson(SAMPLE_JSON);
    expect(Object.keys(out.chars).sort()).toEqual(['H', 'i']);
    expect(out.chars.H!.letter).toBe('H');
    expect(out.chars.i!.letter).toBe('i');
  });

  it('renames xoffset/yoffset/xadvance to xOffset/yOffset/xAdvance', () => {
    const out = reshapeMsdfBmfontJson(SAMPLE_JSON);
    const H = out.chars.H!;
    expect(H.xOffset).toBe(1);
    expect(H.yOffset).toBe(6);
    expect(H.xAdvance).toBe(23);
    // Original lowercase fields must NOT survive — PixiJS reads only the
    // camelCase shape and a stray xoffset would silently zero out
    // positioning.
    expect((H as unknown as Record<string, unknown>).xoffset).toBeUndefined();
    expect((H as unknown as Record<string, unknown>).yoffset).toBeUndefined();
    expect((H as unknown as Record<string, unknown>).xadvance).toBeUndefined();
  });

  it('preserves geometry fields (x/y/width/height/page)', () => {
    const out = reshapeMsdfBmfontJson(SAMPLE_JSON);
    const i = out.chars.i!;
    expect(i).toMatchObject({ id: 105, page: 0, x: 22, y: 0, width: 6, height: 27 });
  });

  it('flattens info.size + lineHeight, and derives baseLineOffset = lineHeight - base', () => {
    const out = reshapeMsdfBmfontJson(SAMPLE_JSON);
    expect(out.fontSize).toBe(32);
    expect(out.lineHeight).toBe(39);
    // PixiJS convention: baseLineOffset is the gap BELOW the baseline
    // (lineHeight - base), NOT `base`. 39 - 31 = 8.
    expect(out.baseLineOffset).toBe(8);
  });

  it('renames distanceField.fieldType/distanceRange to type/range', () => {
    const out = reshapeMsdfBmfontJson(SAMPLE_JSON);
    expect(out.distanceField).toEqual({ type: 'msdf', range: 4 });
  });

  it('throws on a non-msdf fieldType instead of silently casting', () => {
    // msdf-bmfont-xml can emit sdf/psdf/msdf via --field-type. The MSDF
    // shader path only renders true multi-channel fields correctly, so a
    // mismatch must fail loudly rather than cast away the discrepancy.
    const sdfJson = {
      ...SAMPLE_JSON,
      distanceField: { fieldType: 'sdf', distanceRange: 4 },
    };
    expect(() => reshapeMsdfBmfontJson(sdfJson)).toThrow(/expected fieldType 'msdf', got 'sdf'/);
  });

  it('attaches kernings to the LEFT char keyed by the RIGHT char string', () => {
    const out = reshapeMsdfBmfontJson(SAMPLE_JSON);
    // 'H' is the left, 'i' is the right; kerning lives on H keyed by 'i'.
    expect(out.chars.H!.kerning).toEqual({ i: -1 });
    expect(out.chars.i!.kerning).toEqual({});
  });

  it('emits an empty kerning dict on chars when the input has no kernings for them', () => {
    const noKernings = { ...SAMPLE_JSON, kernings: [] };
    const out = reshapeMsdfBmfontJson(noKernings);
    expect(out.chars.H!.kerning).toEqual({});
    expect(out.chars.i!.kerning).toEqual({});
  });
});
