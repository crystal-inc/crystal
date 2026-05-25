import { describe, it, expect, vi } from 'vitest';
import { createSdfPrewarm } from '../../../../src/shapes/text/sdf/sdfPrewarm';

describe('createSdfPrewarm', () => {
  it('on font registration, threads codepoint→glyph mapping through worker + builder', async () => {
    const workerHost = { generate: vi.fn(async () => ({
      type: 'generated', requestId: 1, glyphIds: [44, 73],
      offsets: new Uint32Array([0, 64 * 64 * 3]),
      sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * 2),
      metrics: [
        { glyphId: 44, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
        { glyphId: 73, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
      ],
      fontMetrics: { fontSize: 64, lineHeight: 75, baseLineOffset: 14 },
    })), destroy: vi.fn() };
    const fontBuilder = vi.fn();
    // 'H' (codepoint 72) → glyph 44 in Roboto; 'e' (101) → glyph 73.
    const usedGlyphs = vi.fn(async () => new Map([[72, 44], [101, 73]]));
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as any,
      buildDynamicFont: fontBuilder,
      scanUsedGlyphsFor: usedGlyphs,
      sdfSize: 64,
      pxRange: 4,
    });
    await prewarm.onFontRegistered({
      family: 'Roboto',
      weight: 400,
      italic: false,
      hash: 'abc',
      buffer: new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
      typeface: {} as any, fontFace: {} as any,
    });
    expect(workerHost.generate).toHaveBeenCalledTimes(1);
    // Worker receives glyph ids (HarfBuzz uses them for outline extraction).
    const generateArg = (workerHost.generate as any).mock.calls[0][0];
    expect(generateArg.glyphIds).toEqual([44, 73]);
    expect(fontBuilder).toHaveBeenCalledTimes(1);
    // Builder receives codepoints (BitmapFont chars dict must key by them
    // for PixiJS BitmapText's char-by-char lookup to resolve).
    const builderArg = (fontBuilder as any).mock.calls[0][0];
    expect(builderArg.codepoints).toEqual([72, 101]);
    expect(builderArg.glyphIds).toEqual([44, 73]);
  });

  it('no-ops when the extractor returns an empty map', async () => {
    const workerHost = { generate: vi.fn(), destroy: vi.fn() };
    const fontBuilder = vi.fn();
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as any,
      buildDynamicFont: fontBuilder,
      scanUsedGlyphsFor: vi.fn(async () => new Map()),
      sdfSize: 64,
      pxRange: 4,
    });
    await prewarm.onFontRegistered({
      family: 'Inter', weight: 400, italic: false, hash: 'h',
      buffer: new ArrayBuffer(0), typeface: {} as any, fontFace: {} as any,
    });
    expect(workerHost.generate).not.toHaveBeenCalled();
    expect(fontBuilder).not.toHaveBeenCalled();
  });
});
