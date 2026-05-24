import { describe, it, expect, vi } from 'vitest';

// Mock pixi.js — we only need BitmapFont's constructor signature.
vi.mock('pixi.js', () => {
  class FakeTexture { constructor(public source: any) {} }
  class FakeBufferImageSource { constructor(public opts: any) {} update = vi.fn(); }
  class FakeBitmapFont {
    constructor(public opts: any) {}
    destroy = vi.fn();
  }
  const BitmapFontManager = { installFont: vi.fn() };
  return { Texture: FakeTexture, BufferImageSource: FakeBufferImageSource, BitmapFont: FakeBitmapFont, BitmapFontManager };
});

import { buildDynamicBitmapFont } from '../../../../src/shapes/text/sdf/sdfFontBuilder';
import { BitmapFontManager } from 'pixi.js';

describe('buildDynamicBitmapFont', () => {
  it('packs SDF tiles into a single page texture and emits BitmapFont with correct chars metadata', () => {
    const sdfBitmaps = new ArrayBuffer(64 * 64 * 3 * 2); // 2 glyphs at 64×64 RGB
    const result = buildDynamicBitmapFont({
      fontFamily: 'Roboto-MSDF-Regular',
      glyphIds: [65, 66],
      metrics: [
        { glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
        { glyphId: 66, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 34 },
      ],
      offsets: new Uint32Array([0, 64 * 64 * 3]),
      sdfBitmaps,
      sdfSize: 64,
      pxRange: 4,
      lineHeight: 70,
      fontSize: 64,
      baseLineOffset: 50,
      pageWidth: 2048,
      pageHeight: 2048,
    });
    expect(result.font).toBeDefined();
    expect((BitmapFontManager as any).installFont).toHaveBeenCalledWith(result.font);
    expect((result.font as any).opts.data.fontFamily).toBe('Roboto-MSDF-Regular');
    expect((result.font as any).opts.data.distanceField).toEqual({ type: 'msdf', range: 4 });
    // chars keyed by glyphId; verify 65 and 66 are present with the metrics we passed.
    expect((result.font as any).opts.data.chars['65']).toMatchObject({ id: 65, xAdvance: 32 });
    expect((result.font as any).opts.data.chars['66']).toMatchObject({ id: 66, xAdvance: 34 });
  });
});
