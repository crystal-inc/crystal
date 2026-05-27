import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('pixi.js', () => {
  class FakeTexture { constructor(public source: any) {} }
  class FakeBufferImageSource { constructor(public opts: any) {} update = vi.fn(); }
  class FakeBitmapFont {
    constructor(public opts: any) {}
    destroy = vi.fn();
  }
  // Cache mock mirrors PixiJS v8's API surface used by buildDynamicBitmapFont:
  // `set` (always) plus `has` + `get` + `remove` (used by the re-bake-safe
  // teardown path that destroys a prior BitmapFont under the same key).
  const _store = new Map<string, unknown>();
  const Cache = {
    set: vi.fn((key: string, value: unknown) => _store.set(key, value)),
    has: vi.fn((key: string) => _store.has(key)),
    get: vi.fn((key: string) => _store.get(key)),
    remove: vi.fn((key: string) => _store.delete(key)),
    // Test-only escape hatch — vitest's `beforeEach` calls this to keep the
    // shared module-level Map from leaking across test files.
    _reset: () => _store.clear(),
  };
  return { Texture: FakeTexture, BufferImageSource: FakeBufferImageSource, BitmapFont: FakeBitmapFont, Cache };
});

import { buildDynamicBitmapFont } from '../../../../src/shapes/text/sdf/sdfFontBuilder';
import { createSdfBitmapFontStore } from '../../../../src/shapes/text/sdf/sdfBitmapFontStore';
import { Cache } from 'pixi.js';

describe('buildDynamicBitmapFont', () => {
  // 16MB pageBytes alloc + nested RGB→RGBA copy runs ~2.3s in isolation but
  // can blow past vitest's 5s default under full-suite load (env + setup +
  // other suites compete for CPU). Raise the per-test timeout so the failure
  // mode is "real failure" rather than "system busy".
  it('packs SDF tiles into a single page texture and registers BitmapFont under `${fontFamily}-bitmap`', { timeout: 15000 }, () => {
    const sdfBitmaps = new ArrayBuffer(64 * 64 * 3 * 2); // 2 glyphs at 64×64 RGB
    // Codepoints 65 ('A') and 66 ('B') happen to map to themselves as
    // glyphIds in this synthetic fixture (no cmap involvement). Real fonts
    // typically have different glyph ids — the input parallel arrays let
    // the chars dict key by codepoint while metrics align with glyphId.
    const result = buildDynamicBitmapFont({
      fontFamily: 'Roboto-MSDF-Regular',
      slices: [{
        codepoints: [65, 66],
        glyphIds: [65, 66],
        metrics: [
          { glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
          { glyphId: 66, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 34 },
        ],
        offsets: new Uint32Array([0, 64 * 64 * 3]),
        sdfBitmaps,
        glyphPathsSvg: ['', ''],
      }],
      sdfSize: 64,
      pxRange: 4,
      lineHeight: 70,
      fontSize: 64,
      baseLineOffset: 50,
      pageWidth: 2048,
      pageHeight: 2048,
      upem: 2048,
    });
    expect(result.font).toBeDefined();
    // Registration matches what PixiJS's own `bitmapFontCachePlugin` writes
    // after Assets.load resolves a .fnt — same cache key shape, same lookup
    // path inside BitmapText. See loadBitmapFont.mjs.
    expect((Cache as any).set).toHaveBeenCalledWith('Roboto-MSDF-Regular-bitmap', result.font);
    expect((result.font as any).opts.data.fontFamily).toBe('Roboto-MSDF-Regular');
    expect((result.font as any).opts.data.distanceField).toEqual({ type: 'msdf', range: 4 });
    // chars keyed by the ACTUAL CHARACTER. PixiJS BitmapFont's ctor re-derives
    // `id` via `key.codePointAt(0)` and BitmapText shapes by `chars[char]`.
    // Keying by `String(codepoint)` would resolve `id = '6'.codePointAt(0) = 54`,
    // not 65 — BitmapText's 'A' lookup would miss.
    expect((result.font as any).opts.data.chars['A']).toMatchObject({ id: 65, letter: 'A', xAdvance: 32 });
    expect((result.font as any).opts.data.chars['B']).toMatchObject({ id: 66, letter: 'B', xAdvance: 34 });
  });

  it('merges multiple slices into one chars dict — Polish ż lands alongside Latin A on the same page', () => {
    (Cache as any)._reset();
    // Multi-subset bake: slice 0 is the `latin` subset (glyph for 'A');
    // slice 1 is the `latin-ext` subset (glyph for 'ż' / 0x17C). The
    // builder unions both into one BitmapFont so PixiJS BitmapText's
    // chars lookup resolves either codepoint via the same font.
    const result = buildDynamicBitmapFont({
      fontFamily: 'Roboto-multi',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [{ glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
          offsets: new Uint32Array([0]),
          sdfBitmaps: new ArrayBuffer(64 * 64 * 3),
          glyphPathsSvg: [''],
        },
        {
          codepoints: [0x17c],
          glyphIds: [555],
          metrics: [{ glyphId: 555, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 40 }],
          offsets: new Uint32Array([0]),
          sdfBitmaps: new ArrayBuffer(64 * 64 * 3),
          glyphPathsSvg: [''],
        },
      ],
      sdfSize: 64,
      pxRange: 4,
      lineHeight: 70,
      fontSize: 64,
      baseLineOffset: 50,
      pageWidth: 2048,
      pageHeight: 2048,
      upem: 2048,
    });
    const chars = (result.font as any).opts.data.chars;
    expect(chars['A']).toMatchObject({ id: 65, xAdvance: 32 });
    expect(chars['ż']).toMatchObject({ id: 0x17c, xAdvance: 40 });
    // Different cells on the page so the atlas sampling doesn't collide.
    expect(chars['A'].x).not.toBe(chars['ż'].x);
  });

  it('removes the cache entry on re-bake of the same key (does NOT destroy — sprites still reference the prior atlas)', () => {
    (Cache as any)._reset();
    const args = {
      fontFamily: 'Re-Bake',
      slices: [{
        codepoints: [65],
        glyphIds: [65],
        metrics: [{ glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
        offsets: new Uint32Array([0]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 3),
        glyphPathsSvg: [''],
      }],
      sdfSize: 64,
      pxRange: 4,
      lineHeight: 70,
      fontSize: 64,
      baseLineOffset: 50,
      pageWidth: 2048,
      pageHeight: 2048,
      upem: 2048,
    };
    const first = buildDynamicBitmapFont(args);
    const second = buildDynamicBitmapFont({
      ...args,
      slices: [{
        codepoints: [65, 66],
        glyphIds: [65, 66],
        metrics: [
          { glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
          { glyphId: 66, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 34 },
        ],
        offsets: new Uint32Array([0, 64 * 64 * 3]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * 2),
        glyphPathsSvg: ['', ''],
      }],
    });
    // Deliberately NOT destroyed — see the doc comment on the re-bake
    // teardown path. Existing BitmapText sprites would render transparent
    // if their atlas textures vanished mid-frame; we let the GC handle
    // the prior font's lifetime.
    expect((first.font as any).destroy).not.toHaveBeenCalled();
    expect((second.font as any).destroy).not.toHaveBeenCalled();
    // remove was called BEFORE the second set so PixiJS's "already has key"
    // warning never fires; the final cache state holds the SECOND font.
    expect((Cache as any).remove).toHaveBeenCalledWith('Re-Bake-bitmap');
    expect((Cache as any).get('Re-Bake-bitmap')).toBe(second.font);
  });

  it('throws when codepoints and glyphIds lengths disagree inside a slice', () => {
    expect(() =>
      buildDynamicBitmapFont({
        fontFamily: 'Mismatch',
        slices: [{
          codepoints: [65, 66, 67],
          glyphIds: [65, 66],
          metrics: [
            { glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
            { glyphId: 66, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 34 },
          ],
          offsets: new Uint32Array([0, 64 * 64 * 3]),
          sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * 2),
          glyphPathsSvg: ['', '', ''],
        }],
        sdfSize: 64,
        pxRange: 4,
        lineHeight: 70,
        fontSize: 64,
        baseLineOffset: 50,
        pageWidth: 2048,
        pageHeight: 2048,
      upem: 2048,
      }),
    ).toThrow(/length mismatch/);
  });

  it('throws when called with zero slices', () => {
    expect(() =>
      buildDynamicBitmapFont({
        fontFamily: 'Empty',
        slices: [],
        sdfSize: 64,
        pxRange: 4,
        lineHeight: 70,
        fontSize: 64,
        baseLineOffset: 50,
        pageWidth: 2048,
        pageHeight: 2048,
      upem: 2048,
      }),
    ).toThrow(/at least one bake slice/);
  });
});

import { registerMsdfFont, hasMsdfFont, isStaticMsdfFont, clearMsdfRegistry, getMsdfFontFamily } from '../../../../src/shapes/text/msdf/msdfFontRegistry';

describe('buildDynamicBitmapFont registry integration', () => {
  beforeEach(() => {
    clearMsdfRegistry();
    (Cache as any)._reset();
  });
  it('registers the built font in the MSDF registry so TextShape can dispatch it', () => {
    buildDynamicBitmapFont({
      fontFamily: 'Roboto-700-italic-MSDF',
      slices: [{
        codepoints: [65],
        glyphIds: [65],
        metrics: [{ glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
        offsets: new Uint32Array([0]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 3),
        glyphPathsSvg: [''],
      }],
      sdfSize: 64, pxRange: 4,
      lineHeight: 70, fontSize: 64, baseLineOffset: 50,
      pageWidth: 2048, pageHeight: 2048,
            upem: 2048,
    });
    expect(hasMsdfFont('Roboto', 700, true)).toBe(true);
    expect(getMsdfFontFamily('Roboto', 700, true)).toBe('Roboto-700-italic-MSDF');
    // Source MUST be 'dynamic' — the createDocSdfExtractor guard skips
    // STATIC entries only; if a dynamic bake landed without the source
    // tag (or with source === 'static'), subsequent subset arrivals
    // (latin-ext, cyrillic, …) would be silently dropped by the
    // extractor and their codepoints would render as `.notdef`.
    expect(isStaticMsdfFont('Roboto', 700, true)).toBe(false);
  });
});

describe('buildDynamicBitmapFont — store path support', () => {
  beforeEach(() => {
    clearMsdfRegistry();
    (Cache as any)._reset();
  });

  it('stores glyph paths in the supplied font store, keyed by codepoint', () => {
    const store = createSdfBitmapFontStore();
    const key = { family: 'roboto', fontHash: 'roboto', weight: 400, italic: false, axesKey: '' };
    buildDynamicBitmapFont({
      fontFamily: 'Roboto-MSDF',
      slices: [{
        codepoints: [65, 66],
        glyphIds: [36, 37],
        metrics: [
          { glyphId: 36, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
          { glyphId: 37, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 34 },
        ],
        offsets: new Uint32Array([0, 64 * 64 * 3]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * 2),
        glyphPathsSvg: ['M 0 0 L 10 0 Z', 'M 5 0 L 15 5 Z'],
      }],
      sdfSize: 64, pxRange: 4,
      lineHeight: 70, fontSize: 64, baseLineOffset: 50,
      pageWidth: 2048, pageHeight: 2048,
            upem: 2048,
      fontStore: store,
      fontStoreKey: key,
    });
    const paths = store.getPaths(key);
    expect(paths).not.toBeNull();
    expect(paths!.get(65)).toBe('M 0 0 L 10 0 Z');
    expect(paths!.get(66)).toBe('M 5 0 L 15 5 Z');
  });

  it('skips empty path strings (whitespace / .notdef) when populating the store', () => {
    const store = createSdfBitmapFontStore();
    const key = { family: 'roboto', fontHash: 'roboto', weight: 400, italic: false, axesKey: '' };
    buildDynamicBitmapFont({
      fontFamily: 'Roboto-MSDF',
      slices: [{
        codepoints: [65, 32],
        glyphIds: [36, 3],
        metrics: [
          { glyphId: 36, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
          { glyphId: 3, width: 0, height: 0, xOffset: 0, yOffset: 0, xAdvance: 16 },
        ],
        offsets: new Uint32Array([0, 64 * 64 * 3]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * 2),
        glyphPathsSvg: ['M A Z', ''],
      }],
      sdfSize: 64, pxRange: 4,
      lineHeight: 70, fontSize: 64, baseLineOffset: 50,
      pageWidth: 2048, pageHeight: 2048,
            upem: 2048,
      fontStore: store,
      fontStoreKey: key,
    });
    const paths = store.getPaths(key);
    expect(paths!.has(65)).toBe(true);
    expect(paths!.has(32)).toBe(false);
  });

  it('omits path storage when fontStore option is absent (backward-compatible)', () => {
    expect(() =>
      buildDynamicBitmapFont({
        fontFamily: 'NoStoreFont',
        slices: [{
          codepoints: [65],
          glyphIds: [36],
          metrics: [{ glyphId: 36, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
          offsets: new Uint32Array([0]),
          sdfBitmaps: new ArrayBuffer(64 * 64 * 3),
          glyphPathsSvg: ['M 0 0 Z'],
        }],
        sdfSize: 64, pxRange: 4,
        lineHeight: 70, fontSize: 64, baseLineOffset: 50,
        pageWidth: 2048, pageHeight: 2048,
            upem: 2048,
      }),
    ).not.toThrow();
  });
});
