import { describe, it, expect, vi } from 'vitest';
import { createSdfPrewarm } from '../../../../src/shapes/text/sdf/sdfPrewarm';
import type { RegisteredFont } from '../../../../src/shapes/text/harfbuzzjs/fontRegistry';

function fakeEntry(family: string, weight: number, italic: boolean, subsetTag?: string): RegisteredFont {
  return {
    family,
    weight,
    italic,
    hash: subsetTag ?? 'canonical',
    face: {} as RegisteredFont['face'],
    font: {} as RegisteredFont['font'],
    fontFace: {} as RegisteredFont['fontFace'],
    buffer: new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
    subsetTag,
  };
}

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
    const entry = fakeEntry('Roboto', 400, false);
    // Single-typeface extractor: one bucket maps to the registered entry,
    // which contains the codepoint→glyph map for the doc.
    const usedGlyphs = vi.fn(async () => new Map([[entry, new Map([[72, 44], [101, 73]])]]));
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as any,
      buildDynamicFont: fontBuilder,
      scanUsedGlyphsFor: usedGlyphs,
      sdfSize: 64,
      pxRange: 4,
    });
    await prewarm.onFontRegistered(entry);
    expect(workerHost.generate).toHaveBeenCalledTimes(1);
    const generateArg = (workerHost.generate as any).mock.calls[0][0];
    expect(generateArg.glyphIds).toEqual([44, 73]);
    expect(fontBuilder).toHaveBeenCalledTimes(1);
    const builderArg = (fontBuilder as any).mock.calls[0][0];
    // Builder receives a single slice containing the codepoint+glyph
    // arrays — the multi-slice path collapses to one slice when there's
    // only one covering typeface.
    expect(builderArg.slices).toHaveLength(1);
    expect(builderArg.slices[0].codepoints).toEqual([72, 101]);
    expect(builderArg.slices[0].glyphIds).toEqual([44, 73]);
  });

  it('multi-typeface bake fans out to one worker call per subset and merges slices in the builder', async () => {
    const latin = fakeEntry('Roboto', 400, false);
    const latinExt = fakeEntry('Roboto', 400, false, 'latin-ext');
    const workerHost = {
      generate: vi.fn(async (req: any) => ({
        type: 'generated',
        requestId: req.glyphIds[0]!,
        glyphIds: req.glyphIds,
        offsets: new Uint32Array(req.glyphIds.map((_: unknown, i: number) => i * 64 * 64 * 3)),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * req.glyphIds.length),
        metrics: req.glyphIds.map((gid: number) => ({
          glyphId: gid, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32,
        })),
        fontMetrics: { fontSize: 64, lineHeight: 75, baseLineOffset: 14 },
      })),
      destroy: vi.fn(),
    };
    const fontBuilder = vi.fn();
    const usedGlyphs = vi.fn(async () => new Map([
      [latin, new Map([[0x41, 100]])],     // 'A' from latin TTF
      [latinExt, new Map([[0x17c, 200]])], // 'ż' from latin-ext TTF
    ]));
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as any,
      buildDynamicFont: fontBuilder,
      scanUsedGlyphsFor: usedGlyphs,
      sdfSize: 64,
      pxRange: 4,
    });
    await prewarm.onFontRegistered(latin);
    // Two worker calls — one per typeface bucket.
    expect(workerHost.generate).toHaveBeenCalledTimes(2);
    expect(fontBuilder).toHaveBeenCalledTimes(1);
    const builderArg = (fontBuilder as any).mock.calls[0][0];
    expect(builderArg.slices).toHaveLength(2);
    // Both slices land in the merged BitmapFont; codepoint sets are
    // disjoint so order doesn't matter for the union. Sort numerically
    // (default Array.sort is lexicographic which would put 65 before 380).
    const allCps = builderArg.slices
      .flatMap((s: any) => s.codepoints)
      .sort((a: number, b: number) => a - b);
    expect(allCps).toEqual([0x41, 0x17c]);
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
    await prewarm.onFontRegistered(fakeEntry('Inter', 400, false));
    expect(workerHost.generate).not.toHaveBeenCalled();
    expect(fontBuilder).not.toHaveBeenCalled();
  });
});

describe('createSdfPrewarm.tryAppendNewCodepoints', () => {
  it('returns false when no font store is configured (no atlas state to extend)', async () => {
    const prewarm = createSdfPrewarm({
      workerHost: { generate: vi.fn(), destroy: vi.fn() } as any,
      buildDynamicFont: vi.fn(),
      scanUsedGlyphsFor: vi.fn(async () => new Map()),
      sdfSize: 64,
      pxRange: 4,
    });
    const ok = await prewarm.tryAppendNewCodepoints(
      fakeEntry('Roboto', 400, false),
      { chars: {} } as any,
    );
    expect(ok).toBe(false);
  });

  it('returns false when the font store has no atlas state for this key', async () => {
    const store = {
      get: vi.fn(() => null),
      set: vi.fn(),
      getPaths: vi.fn(() => null),
      getUpem: vi.fn(() => null),
      getAtlasState: vi.fn(() => null),
      findAtlasStateByFamily: vi.fn(() => null),
      setPaths: vi.fn(),
      destroy: vi.fn(),
    };
    const prewarm = createSdfPrewarm({
      workerHost: { generate: vi.fn(), destroy: vi.fn() } as any,
      buildDynamicFont: vi.fn(),
      scanUsedGlyphsFor: vi.fn(async () => new Map()),
      sdfSize: 64,
      pxRange: 4,
      bitmapFontStore: store as any,
    });
    const ok = await prewarm.tryAppendNewCodepoints(
      fakeEntry('Roboto', 400, false),
      { chars: {} } as any,
    );
    expect(ok).toBe(false);
    expect(store.getAtlasState).toHaveBeenCalled();
  });

  it('returns true (no-op success) when every doc codepoint is already in the font', async () => {
    const store = {
      get: vi.fn(() => null),
      set: vi.fn(),
      getPaths: vi.fn(() => null),
      getUpem: vi.fn(() => null),
      // Atlas state present so we go past the early-out.
      getAtlasState: vi.fn(() => ({
        allocator: {} as any,
        pageWidth: 1024,
        pageHeight: 1024,
      })),
      findAtlasStateByFamily: vi.fn(() => null),
      setPaths: vi.fn(),
      destroy: vi.fn(),
    };
    const entry = fakeEntry('Roboto', 400, false);
    const workerHost = { generate: vi.fn(), destroy: vi.fn() };
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as any,
      buildDynamicFont: vi.fn(),
      // Extractor reports 'A' is in the doc — already in the font's chars.
      scanUsedGlyphsFor: vi.fn(async () => new Map([[entry, new Map([[65, 100]])]])),
      sdfSize: 64,
      pxRange: 4,
      bitmapFontStore: store as any,
    });
    const ok = await prewarm.tryAppendNewCodepoints(entry, { chars: { A: {} } } as any);
    expect(ok).toBe(true);
    // No worker call — there were no new codepoints to bake.
    expect(workerHost.generate).not.toHaveBeenCalled();
  });
});
