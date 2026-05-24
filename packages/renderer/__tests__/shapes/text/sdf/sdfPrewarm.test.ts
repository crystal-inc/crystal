import { describe, it, expect, vi } from 'vitest';
import { createSdfPrewarm } from '../../../../src/shapes/text/sdf/sdfPrewarm';

describe('createSdfPrewarm', () => {
  it('on font registration, generates SDFs for the doc\'s used glyphs for that font', async () => {
    const workerHost = { generate: vi.fn(async () => ({
      type: 'generated', requestId: 1, glyphIds: [65, 66],
      offsets: new Uint32Array([0, 64 * 64 * 3]),
      sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * 2),
      metrics: [
        { glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
        { glyphId: 66, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
      ],
    })), destroy: vi.fn() };
    const fontBuilder = vi.fn();
    const usedGlyphs = vi.fn(async () => new Set([65, 66]));
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as any,
      buildDynamicFont: fontBuilder,
      scanUsedGlyphsFor: usedGlyphs,
      sdfSize: 64,
      pxRange: 4,
    });
    await prewarm.onFontRegistered({
      family: 'Inter',
      weight: 400,
      italic: false,
      hash: 'abc',
      buffer: new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
      typeface: {} as any, fontFace: {} as any,
    });
    expect(workerHost.generate).toHaveBeenCalled();
    expect(fontBuilder).toHaveBeenCalled();
  });
});
