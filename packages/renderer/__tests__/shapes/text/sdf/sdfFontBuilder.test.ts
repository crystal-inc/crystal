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
      codepoints: [65, 66],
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

  it('destroys the prior BitmapFont + removes the cache entry on re-bake of the same key', () => {
    (Cache as any)._reset();
    const args = {
      fontFamily: 'Re-Bake',
      codepoints: [65],
      glyphIds: [65],
      metrics: [{ glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
      offsets: new Uint32Array([0]),
      sdfBitmaps: new ArrayBuffer(64 * 64 * 3),
      sdfSize: 64,
      pxRange: 4,
      lineHeight: 70,
      fontSize: 64,
      baseLineOffset: 50,
      pageWidth: 2048,
      pageHeight: 2048,
    };
    const first = buildDynamicBitmapFont(args);
    const second = buildDynamicBitmapFont({ ...args, codepoints: [65, 66], glyphIds: [65, 66],
      metrics: [
        { glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
        { glyphId: 66, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 34 },
      ],
      offsets: new Uint32Array([0, 64 * 64 * 3]),
      sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * 2),
    });
    expect((first.font as any).destroy).toHaveBeenCalledTimes(1);
    expect((second.font as any).destroy).not.toHaveBeenCalled();
    // remove was called BEFORE the second set so PixiJS's "already has key"
    // warning never fires; the final cache state holds the SECOND font.
    expect((Cache as any).remove).toHaveBeenCalledWith('Re-Bake-bitmap');
    expect((Cache as any).get('Re-Bake-bitmap')).toBe(second.font);
  });

  it('throws when codepoints and glyphIds lengths disagree', () => {
    expect(() =>
      buildDynamicBitmapFont({
        fontFamily: 'Mismatch',
        codepoints: [65, 66, 67],
        glyphIds: [65, 66],
        metrics: [
          { glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 },
          { glyphId: 66, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 34 },
        ],
        offsets: new Uint32Array([0, 64 * 64 * 3]),
        sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * 2),
        sdfSize: 64,
        pxRange: 4,
        lineHeight: 70,
        fontSize: 64,
        baseLineOffset: 50,
        pageWidth: 2048,
        pageHeight: 2048,
      }),
    ).toThrow(/length mismatch/);
  });
});

import { registerMsdfFont, hasMsdfFont, clearMsdfRegistry, getMsdfFontFamily } from '../../../../src/shapes/text/msdf/msdfFontRegistry';

describe('buildDynamicBitmapFont registry integration', () => {
  beforeEach(() => {
    clearMsdfRegistry();
    (Cache as any)._reset();
  });
  it('registers the built font in the MSDF registry so TextShape can dispatch it', () => {
    buildDynamicBitmapFont({
      fontFamily: 'Roboto-700-italic-MSDF',
      codepoints: [65],
      glyphIds: [65], metrics: [{ glyphId: 65, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 }],
      offsets: new Uint32Array([0]),
      sdfBitmaps: new ArrayBuffer(64 * 64 * 3),
      sdfSize: 64, pxRange: 4,
      lineHeight: 70, fontSize: 64, baseLineOffset: 50,
      pageWidth: 2048, pageHeight: 2048,
    });
    expect(hasMsdfFont('Roboto', 700, true)).toBe(true);
    expect(getMsdfFontFamily('Roboto', 700, true)).toBe('Roboto-700-italic-MSDF');
  });
});
