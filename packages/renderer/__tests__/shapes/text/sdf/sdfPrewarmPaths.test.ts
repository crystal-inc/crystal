/**
 * Regression coverage for the path-commit gap in
 * `sdfPrewarm.tryAppendNewCodepoints` AND
 * `sdfPrewarm.onFontRegistered`'s existing-font fast path. Before the
 * fixes, a successful incremental atlas-append committed glyph cells
 * into the BitmapFont but NEVER called `fontStore.setPaths(...)` — so
 * the stroke pipeline's `lookupGlyphPaths` returned `null` for every
 * codepoint added via either fast-path and strokes silently failed to
 * render.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock the font builder so we don't need a real PixiJS BitmapFont to
// exercise the append-success branch. The real implementation lives in a
// sibling unit test; here we only care that paths land in the store after
// a successful append.
vi.mock('../../../../src/shapes/text/sdf/sdfFontBuilder', () => ({
  appendGlyphsToFont: vi.fn(() => true),
}));

vi.mock('../../../../src/shapes/text/msdf', () => ({
  notifyMsdfUpdated: vi.fn(),
}));

vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  // The path-commit canonical-key lookup uses `getRegistered` to map an
  // entry to the canonical hash for the (family, weight, italic) slot.
  // Returning `null` here makes the fallback (entry's own hash) kick in,
  // which keeps the test self-contained while still exercising the merge
  // behaviour.
  getRegistered: vi.fn(() => null),
  // `tryAppendNewCodepoints` buckets supplied codepoints by covering subset
  // via `getCoveringFont`. Returning null here forces the fallback to the
  // entry itself (canonical-binary case) — what these single-entry tests
  // exercise.
  getCoveringFont: vi.fn(() => null),
}));

vi.mock('pixi.js', async () => {
  // Minimal stub for the Cache surface used by `onFontRegistered`'s
  // existing-font fast path.
  const cache = new Map<string, unknown>();
  return {
    Cache: {
      has: (k: string) => cache.has(k),
      get: (k: string) => cache.get(k),
      set: (k: string, v: unknown) => cache.set(k, v),
      remove: (k: string) => cache.delete(k),
    },
  };
});

import { createSdfPrewarm } from '../../../../src/shapes/text/sdf/sdfPrewarm';
import type { RegisteredFont } from '../../../../src/shapes/text/harfbuzzjs/fontRegistry';

function fakeEntry(
  family: string,
  weight: number,
  italic: boolean,
  cpToGid: Record<number, number> = {},
): RegisteredFont {
  return {
    family,
    weight,
    italic,
    hash: 'canonical',
    face: {} as RegisteredFont['face'],
    font: {
      nominalGlyph: (cp: number) => cpToGid[cp],
    } as unknown as RegisteredFont['font'],
    fontFace: {} as RegisteredFont['fontFace'],
    buffer: new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
  };
}

describe('createSdfPrewarm.tryAppendNewCodepoints — paths', () => {
  it('commits glyph paths to the fontStore after a successful append', async () => {
    const setPathsCalls: Array<{ paths: ReadonlyMap<number, string>; upem: number | undefined }> = [];
    const store = {
      get: vi.fn(() => null),
      set: vi.fn(),
      getPaths: vi.fn(() => new Map<number, string>()),
      getUpem: vi.fn(() => 2048),
      getAtlasState: vi.fn(() => ({
        allocator: {} as never,
        pageWidth: 1024,
        pageHeight: 1024,
      })),
      findAtlasStateByFamily: vi.fn(() => null),
      setPaths: vi.fn((_key: unknown, paths: ReadonlyMap<number, string>, upem?: number) => {
        setPathsCalls.push({ paths, upem });
      }),
      destroy: vi.fn(),
    };
    // entry's font.nominalGlyph(65) → 100, matching the worker's response.
    const entry = fakeEntry('Roboto', 400, false, { 65: 100 });
    // 65 ('A') is brand new (font.chars is empty). The bake response below
    // emits a non-empty SVG path for it — exactly what HarfBuzz would emit
    // for a real outline glyph.
    const workerHost = {
      generate: vi.fn(async () => ({
        type: 'generated',
        requestId: 1,
        glyphIds: [100],
        offsets: new Uint32Array([0]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 4),
        metrics: [{ glyphId: 100, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
        fontMetrics: { fontSize: 64, lineHeight: 75, baseLineOffset: 14, upem: 2048 },
        glyphPathsSvg: ['M0 0 L10 10 Z'],
      })),
      destroy: vi.fn(),
    };
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as never,
      buildDynamicFont: vi.fn(),
      scanUsedGlyphsFor: vi.fn(async () => new Map([[entry, new Map([[65, 100]])]])),
      sdfSize: 64,
      pxRange: 4,
      bitmapFontStore: store as never,
    });
    const ok = await prewarm.tryAppendNewCodepoints(
      entry,
      { chars: {} } as never,
      new Set([65]),
    );
    expect(ok).toBe(true);
    // The append happened — now the path commit must have fired so the
    // stroke pipeline can resolve outlines for codepoint 65.
    expect(store.setPaths).toHaveBeenCalled();
    expect(setPathsCalls.length).toBeGreaterThan(0);
    const lastCall = setPathsCalls[setPathsCalls.length - 1]!;
    expect(lastCall.paths.get(65)).toBe('M0 0 L10 10 Z');
    // upem is preserved (store.getUpem returned 2048 above).
    expect(lastCall.upem).toBe(2048);
  });

  it('falls back to the bake upem when the slot had none (static-seeded Inter)', async () => {
    // A static-seeded Inter slot commits paths with `upem: undefined`, so
    // `getUpem` returns null here. The first typed-new-codepoint append
    // must carry the bake's reported upem forward — otherwise the stroke
    // renderer scales the appended glyph's outline at the wrong physical
    // size (paths present, upem null → default-scale fallback).
    const setPathsCalls: Array<{ paths: ReadonlyMap<number, string>; upem: number | undefined }> = [];
    const store = {
      get: vi.fn(() => null),
      set: vi.fn(),
      getPaths: vi.fn(() => new Map<number, string>()),
      getUpem: vi.fn(() => null),
      getAtlasState: vi.fn(() => ({
        allocator: {} as never,
        pageWidth: 1024,
        pageHeight: 1024,
      })),
      findAtlasStateByFamily: vi.fn(() => null),
      setPaths: vi.fn((_key: unknown, paths: ReadonlyMap<number, string>, upem?: number) => {
        setPathsCalls.push({ paths, upem });
      }),
      destroy: vi.fn(),
    };
    const entry = fakeEntry('Inter', 400, false, { 65: 100 });
    const workerHost = {
      generate: vi.fn(async () => ({
        type: 'generated',
        requestId: 1,
        glyphIds: [100],
        offsets: new Uint32Array([0]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 4),
        metrics: [{ glyphId: 100, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
        fontMetrics: { fontSize: 64, lineHeight: 75, baseLineOffset: 14, upem: 2048 },
        glyphPathsSvg: ['M0 0 L10 10 Z'],
      })),
      destroy: vi.fn(),
    };
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as never,
      buildDynamicFont: vi.fn(),
      scanUsedGlyphsFor: vi.fn(async () => new Map([[entry, new Map([[65, 100]])]])),
      sdfSize: 64,
      pxRange: 4,
      bitmapFontStore: store as never,
    });
    const ok = await prewarm.tryAppendNewCodepoints(
      entry,
      { chars: {} } as never,
      new Set([65]),
    );
    expect(ok).toBe(true);
    expect(setPathsCalls.length).toBeGreaterThan(0);
    const lastCall = setPathsCalls[setPathsCalls.length - 1]!;
    // upem fell back to the bake's reported value rather than undefined/null.
    expect(lastCall.upem).toBe(2048);
  });

  it('merges new paths with the pre-existing path map rather than replacing it', async () => {
    // Pre-existing path for codepoint 0x41 ('A') — e.g. from a prior bake
    // or the static-atlas seed (empty map case). Append for codepoint 0x42
    // ('B') must preserve the 'A' path and add 'B'.
    const existingPaths = new Map<number, string>([[0x41, 'M0 0 Z']]);
    const setPathsCalls: Array<ReadonlyMap<number, string>> = [];
    const store = {
      get: vi.fn(() => null),
      set: vi.fn(),
      getPaths: vi.fn(() => existingPaths),
      getUpem: vi.fn(() => 2048),
      getAtlasState: vi.fn(() => ({
        allocator: {} as never,
        pageWidth: 1024,
        pageHeight: 1024,
      })),
      findAtlasStateByFamily: vi.fn(() => null),
      setPaths: vi.fn((_key: unknown, paths: ReadonlyMap<number, string>) => {
        setPathsCalls.push(paths);
      }),
      destroy: vi.fn(),
    };
    // entry's font.nominalGlyph(0x42) → 101, matching the worker's response.
    const entry = fakeEntry('Roboto', 400, false, { [0x42]: 101 });
    const workerHost = {
      generate: vi.fn(async () => ({
        type: 'generated',
        requestId: 1,
        glyphIds: [101],
        offsets: new Uint32Array([0]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 4),
        metrics: [{ glyphId: 101, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
        fontMetrics: { fontSize: 64, lineHeight: 75, baseLineOffset: 14, upem: 2048 },
        glyphPathsSvg: ['M10 10 L20 20 Z'],
      })),
      destroy: vi.fn(),
    };
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as never,
      buildDynamicFont: vi.fn(),
      scanUsedGlyphsFor: vi.fn(async () => new Map([[entry, new Map([[0x42, 101]])]])),
      sdfSize: 64,
      pxRange: 4,
      bitmapFontStore: store as never,
    });
    // font.chars contains 'A' so only 'B' (0x42) is new and gets baked.
    const ok = await prewarm.tryAppendNewCodepoints(
      entry,
      { chars: { A: {} } } as never,
      new Set([0x42]),
    );
    expect(ok).toBe(true);
    expect(setPathsCalls.length).toBeGreaterThan(0);
    const merged = setPathsCalls[setPathsCalls.length - 1]!;
    expect(merged.get(0x41)).toBe('M0 0 Z');
    expect(merged.get(0x42)).toBe('M10 10 L20 20 Z');
  });
});

describe('createSdfPrewarm.onFontRegistered — existing-font fast path paths', () => {
  it('commits glyph paths to the fontStore after the existing-font append branch', async () => {
    // Scenario: a subset binary (e.g. latin-ext) registers for a slot
    // that already has a BitmapFont in PIXI Cache (the static atlas).
    // The existing-font fast path appends new glyph cells; pre-fix it
    // never committed the bake's per-glyph SVG paths, so strokes on the
    // subset's codepoints silently failed.
    const { Cache } = await import('pixi.js');
    const existingFont = {
      chars: {},
      pages: [{ texture: { source: { width: 1024, height: 1024 } } }],
    };
    Cache.set('Roboto-400-normal-MSDF-bitmap', existingFont);

    const setPathsCalls: Array<{ paths: ReadonlyMap<number, string>; upem: number | undefined }> = [];
    const store = {
      get: vi.fn(() => existingFont as never),
      set: vi.fn(),
      getPaths: vi.fn(() => new Map<number, string>()),
      getUpem: vi.fn(() => null),
      getAtlasState: vi.fn(() => null),
      findAtlasStateByFamily: vi.fn(() => ({
        allocator: { allocCell: vi.fn(() => null) } as never,
        pageWidth: 1024,
        pageHeight: 1024,
      })),
      setPaths: vi.fn((_key: unknown, paths: ReadonlyMap<number, string>, upem?: number) => {
        setPathsCalls.push({ paths, upem });
      }),
      destroy: vi.fn(),
    };
    const entry = fakeEntry('Roboto', 400, false);
    const workerHost = {
      generate: vi.fn(async () => ({
        type: 'generated',
        requestId: 1,
        glyphIds: [200],
        offsets: new Uint32Array([0]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 4),
        metrics: [{ glyphId: 200, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
        fontMetrics: { fontSize: 64, lineHeight: 75, baseLineOffset: 14, upem: 2048 },
        glyphPathsSvg: ['M5 5 L15 15 Z'],
      })),
      destroy: vi.fn(),
    };
    const prewarm = createSdfPrewarm({
      workerHost: workerHost as never,
      buildDynamicFont: vi.fn(),
      // The codepoint 0x105 ('ą') is what a subset arrival like latin-ext
      // typically contributes.
      scanUsedGlyphsFor: vi.fn(async () => new Map([[entry, new Map([[0x105, 200]])]])),
      sdfSize: 64,
      pxRange: 4,
      bitmapFontStore: store as never,
    });
    await prewarm.onFontRegistered(entry);
    // The path commit must have fired so the stroke pipeline can
    // resolve outlines for codepoint 0x105.
    expect(store.setPaths).toHaveBeenCalled();
    expect(setPathsCalls.length).toBeGreaterThan(0);
    const lastCall = setPathsCalls[setPathsCalls.length - 1]!;
    expect(lastCall.paths.get(0x105)).toBe('M5 5 L15 15 Z');
  });
});
