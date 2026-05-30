import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('pixi.js', () => {
  class FakeTexture {
    source: any;
    frame: any;
    orig: any;
    rotate: number;
    constructor(opts: { source: any; frame?: any; orig?: any; rotate?: number }) {
      this.source = opts.source;
      this.frame = opts.frame ?? null;
      this.orig = opts.orig ?? null;
      this.rotate = opts.rotate ?? 0;
    }
  }
  class FakeBufferImageSource {
    constructor(public opts: any) {}
    update = vi.fn();
    get resource() {
      return this.opts.resource;
    }
  }
  class FakeBitmapFont {
    chars: Record<string, any>;
    pages: Array<{ texture: any }>;
    constructor(public opts: any) {
      this.chars = opts.data.chars;
      this.pages = opts.textures.map((t: any) => ({ texture: t }));
    }
    destroy = vi.fn();
  }
  class FakeRectangle {
    constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
  }
  // Real PixiJS `groupD8.transformRectCoords` applies a rotation matrix
  // to map a sub-rect into the page's frame space. For rotate=0 it's the
  // identity translate (out.x = source.x, out.y = source.y, w/h copied).
  // The append-path tests all use rotate=0 so identity is sufficient.
  const groupD8 = {
    transformRectCoords: (
      src: { x: number; y: number; width: number; height: number },
      _pageFrame: any,
      _rotate: number,
      out: FakeRectangle,
    ) => {
      out.x = src.x;
      out.y = src.y;
      out.width = src.width;
      out.height = src.height;
      return out;
    },
  };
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
  return {
    Texture: FakeTexture,
    BufferImageSource: FakeBufferImageSource,
    BitmapFont: FakeBitmapFont,
    Rectangle: FakeRectangle,
    groupD8,
    Cache,
  };
});

import {
  buildDynamicBitmapFont,
  appendGlyphsToFont,
  type BakeSlice,
} from '../../../../src/shapes/text/sdf/sdfFontBuilder';
import { createSdfBitmapFontStore } from '../../../../src/shapes/text/sdf/sdfBitmapFontStore';
import { AtlasPageAllocator } from '../../../../src/shapes/text/sdf/atlasPageAllocator';
import { Cache } from 'pixi.js';

// Helpers — variable-rect (msdfgen-wasm) bake fixtures. Each glyph's RGBA
// bytes are concatenated in `sdfBitmaps` and indexed by `offsets[]`.
function makeRgbaBuffer(byteLength: number, fillByte = 0xff): ArrayBuffer {
  const bytes = new Uint8Array(byteLength).fill(fillByte);
  return bytes.buffer;
}

function rgbaSliceBytes(perGlyphSize: Array<{ w: number; h: number }>): {
  sdfBitmaps: ArrayBuffer;
  offsets: Uint32Array;
} {
  let total = 0;
  const offsets = new Uint32Array(perGlyphSize.length);
  for (let i = 0; i < perGlyphSize.length; i++) {
    offsets[i] = total;
    total += perGlyphSize[i]!.w * perGlyphSize[i]!.h * 4; // RGBA
  }
  return { sdfBitmaps: makeRgbaBuffer(total), offsets };
}

describe('buildDynamicBitmapFont', () => {
  beforeEach(() => {
    (Cache as any)._reset();
  });

  it('packs variable-rect SDF glyphs into a page texture and registers BitmapFont under `${fontFamily}-bitmap`', () => {
    // Two glyphs with DIFFERENT dimensions — msdfgen-wasm produces a per-
    // glyph rect, no longer a fixed sdfSize² tile.
    const sizes = [
      { w: 30, h: 40 }, // 'A' — 30×40
      { w: 28, h: 42 }, // 'B' — 28×42
    ];
    const { sdfBitmaps, offsets } = rgbaSliceBytes(sizes);
    const result = buildDynamicBitmapFont({
      fontFamily: 'Roboto-MSDF-Regular',
      slices: [
        {
          codepoints: [65, 66],
          glyphIds: [65, 66],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
            { glyphId: 66, width: 28, height: 42, xOffset: 0, yOffset: 0, xAdvance: 34 },
          ],
          offsets,
          sdfBitmaps,
          glyphPathsSvg: ['', ''],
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
    expect((result.font as any).opts.data.chars['A']).toMatchObject({
      id: 65,
      letter: 'A',
      xAdvance: 32,
      width: 30, // variable rect — matches msdfgen-wasm output, not sdfSize
      height: 40,
    });
    expect((result.font as any).opts.data.chars['B']).toMatchObject({
      id: 66,
      letter: 'B',
      xAdvance: 34,
      width: 28,
      height: 42,
    });
    // Allocator placed A at (0, 0); B follows horizontally with padding=1.
    expect((result.font as any).opts.data.chars['A'].x).toBe(0);
    expect((result.font as any).opts.data.chars['A'].y).toBe(0);
    expect((result.font as any).opts.data.chars['B'].x).toBe(31); // 30 + 1 padding
    expect((result.font as any).opts.data.chars['B'].y).toBe(0);
  });

  it('skips a glyph larger than the atlas page (advance-only) instead of aborting the whole bake', () => {
    // Second glyph is 200×40 — wider than the 100px page. The old allocCell
    // would throw and reject the entire font's bake; now it becomes an
    // advance-only entry and the normal glyph still bakes.
    const { sdfBitmaps, offsets } = rgbaSliceBytes([{ w: 30, h: 40 }, { w: 200, h: 40 }]);
    const build = () =>
      buildDynamicBitmapFont({
        fontFamily: 'Oversized-MSDF',
        slices: [
          {
            codepoints: [65, 66],
            glyphIds: [65, 66],
            metrics: [
              { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
              { glyphId: 66, width: 200, height: 40, xOffset: 0, yOffset: 0, xAdvance: 210 },
            ],
            offsets,
            sdfBitmaps,
            glyphPathsSvg: ['', ''],
          },
        ],
        sdfSize: 64,
        pxRange: 4,
        lineHeight: 70,
        fontSize: 64,
        baseLineOffset: 50,
        pageWidth: 100,
        pageHeight: 100,
        upem: 2048,
      });
    expect(build).not.toThrow();
    const chars = (build().font as any).opts.data.chars;
    expect(chars['A']).toMatchObject({ id: 65, width: 30, height: 40, xAdvance: 32 });
    // Oversized glyph: keeps layout-correct advance, but no atlas slot (blank).
    expect(chars['B']).toMatchObject({ id: 66, xAdvance: 210, width: 0, height: 0 });
  });

  it('emits zero-extent chars entries for whitespace glyphs (width=0/height=0) without consuming atlas space', () => {
    const { sdfBitmaps, offsets } = rgbaSliceBytes([{ w: 30, h: 40 }, { w: 0, h: 0 }]);
    const result = buildDynamicBitmapFont({
      fontFamily: 'Whitespace-MSDF',
      slices: [
        {
          codepoints: [65, 32], // 'A' + ' '
          glyphIds: [65, 32],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
            // Space: zero-extent, but still has an xAdvance (line cursor must move).
            { glyphId: 32, width: 0, height: 0, xOffset: 0, yOffset: 0, xAdvance: 16 },
          ],
          offsets,
          sdfBitmaps,
          glyphPathsSvg: ['', ''],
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
    expect(chars['A']).toMatchObject({ width: 30, height: 40 });
    expect(chars[' ']).toMatchObject({
      id: 32,
      width: 0,
      height: 0,
      xAdvance: 16,
      letter: ' ',
    });
  });

  it('merges multiple slices into one chars dict — Polish ż lands alongside Latin A on the same page', () => {
    (Cache as any)._reset();
    // Multi-subset bake: slice 0 is the `latin` subset (glyph for 'A');
    // slice 1 is the `latin-ext` subset (glyph for 'ż' / 0x17C). The
    // builder unions both into one BitmapFont so PixiJS BitmapText's
    // chars lookup resolves either codepoint via the same font.
    const a = rgbaSliceBytes([{ w: 30, h: 40 }]);
    const z = rgbaSliceBytes([{ w: 28, h: 42 }]);
    const result = buildDynamicBitmapFont({
      fontFamily: 'Roboto-multi',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
          ],
          offsets: a.offsets,
          sdfBitmaps: a.sdfBitmaps,
          glyphPathsSvg: [''],
        },
        {
          codepoints: [0x17c],
          glyphIds: [555],
          metrics: [
            { glyphId: 555, width: 28, height: 42, xOffset: 0, yOffset: 0, xAdvance: 40 },
          ],
          offsets: z.offsets,
          sdfBitmaps: z.sdfBitmaps,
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
    const oneGlyph = rgbaSliceBytes([{ w: 30, h: 40 }]);
    const args = {
      fontFamily: 'Re-Bake',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
          ],
          offsets: oneGlyph.offsets,
          sdfBitmaps: oneGlyph.sdfBitmaps,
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
    };
    const first = buildDynamicBitmapFont(args);
    const twoGlyphs = rgbaSliceBytes([
      { w: 30, h: 40 },
      { w: 28, h: 42 },
    ]);
    const second = buildDynamicBitmapFont({
      ...args,
      slices: [
        {
          codepoints: [65, 66],
          glyphIds: [65, 66],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
            { glyphId: 66, width: 28, height: 42, xOffset: 0, yOffset: 0, xAdvance: 34 },
          ],
          offsets: twoGlyphs.offsets,
          sdfBitmaps: twoGlyphs.sdfBitmaps,
          glyphPathsSvg: ['', ''],
        },
      ],
    });
    // Deliberately NOT destroyed — see the doc comment on the re-bake
    // teardown path. Existing BitmapText sprites would render transparent
    // if their atlas textures vanished mid-frame; we let the deferred
    // timer destroy them after the swap window elapses.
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
        slices: [
          {
            codepoints: [65, 66, 67],
            glyphIds: [65, 66],
            metrics: [
              { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
              { glyphId: 66, width: 28, height: 42, xOffset: 0, yOffset: 0, xAdvance: 34 },
            ],
            offsets: new Uint32Array([0, 30 * 40 * 4]),
            sdfBitmaps: makeRgbaBuffer(30 * 40 * 4 + 28 * 42 * 4),
            glyphPathsSvg: ['', '', ''],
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

import {
  hasMsdfFont,
  clearMsdfRegistry,
  getMsdfFontFamily,
} from '../../../../src/shapes/text/msdf/msdfFontRegistry';

describe('buildDynamicBitmapFont registry integration', () => {
  beforeEach(() => {
    clearMsdfRegistry();
    (Cache as any)._reset();
  });
  it('registers the built font in the MSDF registry so TextShape can dispatch it', () => {
    const one = rgbaSliceBytes([{ w: 30, h: 40 }]);
    buildDynamicBitmapFont({
      fontFamily: 'Roboto-700-italic-MSDF',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
          ],
          offsets: one.offsets,
          sdfBitmaps: one.sdfBitmaps,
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
    expect(hasMsdfFont('Roboto', 700, true)).toBe(true);
    expect(getMsdfFontFamily('Roboto', 700, true)).toBe('Roboto-700-italic-MSDF');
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
    const two = rgbaSliceBytes([
      { w: 30, h: 40 },
      { w: 28, h: 42 },
    ]);
    buildDynamicBitmapFont({
      fontFamily: 'Roboto-MSDF',
      slices: [
        {
          codepoints: [65, 66],
          glyphIds: [36, 37],
          metrics: [
            { glyphId: 36, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
            { glyphId: 37, width: 28, height: 42, xOffset: 0, yOffset: 0, xAdvance: 34 },
          ],
          offsets: two.offsets,
          sdfBitmaps: two.sdfBitmaps,
          glyphPathsSvg: ['M 0 0 L 10 0 Z', 'M 5 0 L 15 5 Z'],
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
    const two = rgbaSliceBytes([{ w: 30, h: 40 }, { w: 0, h: 0 }]);
    buildDynamicBitmapFont({
      fontFamily: 'Roboto-MSDF',
      slices: [
        {
          codepoints: [65, 32],
          glyphIds: [36, 3],
          metrics: [
            { glyphId: 36, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
            { glyphId: 3, width: 0, height: 0, xOffset: 0, yOffset: 0, xAdvance: 16 },
          ],
          offsets: two.offsets,
          sdfBitmaps: two.sdfBitmaps,
          glyphPathsSvg: ['M A Z', ''],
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
      fontStore: store,
      fontStoreKey: key,
    });
    const paths = store.getPaths(key);
    expect(paths!.has(65)).toBe(true);
    expect(paths!.has(32)).toBe(false);
  });

  it('omits path storage when fontStore option is absent (backward-compatible)', () => {
    const one = rgbaSliceBytes([{ w: 30, h: 40 }]);
    expect(() =>
      buildDynamicBitmapFont({
        fontFamily: 'NoStoreFont',
        slices: [
          {
            codepoints: [65],
            glyphIds: [36],
            metrics: [
              { glyphId: 36, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
            ],
            offsets: one.offsets,
            sdfBitmaps: one.sdfBitmaps,
            glyphPathsSvg: ['M 0 0 Z'],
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
      }),
    ).not.toThrow();
  });
});

describe('appendGlyphsToFont', () => {
  beforeEach(() => {
    clearMsdfRegistry();
    (Cache as any)._reset();
  });

  it('appends a new glyph to an existing font without rebuilding', () => {
    // Build with one glyph.
    const store = createSdfBitmapFontStore();
    const key = { family: 'appendable', fontHash: 'appendable', weight: 400, italic: false, axesKey: '' };
    const initial = rgbaSliceBytes([{ w: 30, h: 40 }]);
    const result = buildDynamicBitmapFont({
      fontFamily: 'Appendable-MSDF',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
          ],
          offsets: initial.offsets,
          sdfBitmaps: initial.sdfBitmaps,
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
      fontStore: store,
      fontStoreKey: key,
    });
    // Append a second glyph 'B' using the allocator the build committed to
    // the store (same path production's re-bake observer uses).
    const allocator = store.getAtlasState(key)!.allocator;
    const extra = rgbaSliceBytes([{ w: 28, h: 42 }]);
    const appended = appendGlyphsToFont(
      result.font,
      allocator,
      {
        codepoints: [66],
        glyphIds: [66],
        metrics: [
          { glyphId: 66, width: 28, height: 42, xOffset: 0, yOffset: 0, xAdvance: 34 },
        ],
        offsets: extra.offsets,
        sdfBitmaps: extra.sdfBitmaps,
        glyphPathsSvg: [''],
      } as BakeSlice,
      2048,
      2048,
    );
    expect(appended).toBe(true);
    const chars = (result.font as any).chars;
    expect(chars['A']).toBeDefined();
    expect(chars['B']).toBeDefined();
    expect(chars['B']).toMatchObject({ id: 66, width: 28, height: 42, xAdvance: 34 });
    // 'B' placed AFTER 'A' on the same row (allocator state persisted) —
    // not at (0, 0) like a fresh allocator would have placed it.
    expect(chars['B'].x).toBe(31); // 30 + 1 padding
    expect(chars['B'].y).toBe(0);
    // CRITICAL: the appended char must carry a `texture` sub-Texture that
    // matches the shape PixiJS BitmapFont's constructor produces — without
    // it, `AbstractBitmapTextPipe` guards on `charData?.texture` and
    // silently skips painting the glyph. This is the regression-guard for
    // the bug where appended chars laid out (xAdvance worked) but never
    // painted on canvas.
    expect(chars['B'].texture).toBeDefined();
    expect(chars['B'].texture.source).toBe((result.font as any).pages[0].texture.source);
    expect(chars['B'].texture.orig).toMatchObject({ width: 28, height: 42 });
    expect(chars['B'].texture.frame).toMatchObject({ x: 31, y: 0, width: 28, height: 42 });
    // The atlas texture's source was marked dirty so PixiJS re-uploads it.
    const pageSource = (result.font as any).pages[0].texture.source;
    expect(pageSource.update).toHaveBeenCalled();
  });

  it('skips codepoints that are already in the chars dict (idempotent)', () => {
    const store = createSdfBitmapFontStore();
    const key = { family: 'idempotent', fontHash: 'idempotent', weight: 400, italic: false, axesKey: '' };
    const initial = rgbaSliceBytes([{ w: 30, h: 40 }]);
    const result = buildDynamicBitmapFont({
      fontFamily: 'Idempotent-MSDF',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
          ],
          offsets: initial.offsets,
          sdfBitmaps: initial.sdfBitmaps,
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
      fontStore: store,
      fontStoreKey: key,
    });
    const allocator = store.getAtlasState(key)!.allocator;
    const charsBefore = { ...((result.font as any).chars) };
    const dup = rgbaSliceBytes([{ w: 99, h: 99 }]);
    const appended = appendGlyphsToFont(
      result.font,
      allocator,
      {
        codepoints: [65], // already baked
        glyphIds: [65],
        metrics: [
          { glyphId: 65, width: 99, height: 99, xOffset: 0, yOffset: 0, xAdvance: 9 },
        ],
        offsets: dup.offsets,
        sdfBitmaps: dup.sdfBitmaps,
        glyphPathsSvg: [''],
      } as BakeSlice,
      2048,
      2048,
    );
    expect(appended).toBe(true);
    // Original entry untouched.
    expect((result.font as any).chars['A']).toMatchObject(charsBefore['A']);
  });

  it('handles zero-extent appends (whitespace) — chars entry added, no blit, no texture update', () => {
    const store = createSdfBitmapFontStore();
    const key = { family: 'whitespace-append', fontHash: 'whitespace-append', weight: 400, italic: false, axesKey: '' };
    const initial = rgbaSliceBytes([{ w: 30, h: 40 }]);
    const result = buildDynamicBitmapFont({
      fontFamily: 'Whitespace-Append',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
          ],
          offsets: initial.offsets,
          sdfBitmaps: initial.sdfBitmaps,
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
      fontStore: store,
      fontStoreKey: key,
    });
    const allocator = store.getAtlasState(key)!.allocator;
    const pageSource = (result.font as any).pages[0].texture.source;
    pageSource.update.mockClear();
    const empty = rgbaSliceBytes([{ w: 0, h: 0 }]);
    const appended = appendGlyphsToFont(
      result.font,
      allocator,
      {
        codepoints: [32], // space
        glyphIds: [32],
        metrics: [
          { glyphId: 32, width: 0, height: 0, xOffset: 0, yOffset: 0, xAdvance: 16 },
        ],
        offsets: empty.offsets,
        sdfBitmaps: empty.sdfBitmaps,
        glyphPathsSvg: [''],
      } as BakeSlice,
      2048,
      2048,
    );
    expect(appended).toBe(true);
    expect((result.font as any).chars[' ']).toMatchObject({
      id: 32,
      width: 0,
      height: 0,
      xAdvance: 16,
    });
    // No GPU re-upload for zero-extent additions.
    expect(pageSource.update).not.toHaveBeenCalled();
  });

  it('grows `font.pages` in place when appending requires a new atlas page', () => {
    // Tiny page so a second glyph forces a new page.
    const store = createSdfBitmapFontStore();
    const key = { family: 'tinypage', fontHash: 'tinypage', weight: 400, italic: false, axesKey: '' };
    const initial = rgbaSliceBytes([{ w: 90, h: 90 }]);
    const result = buildDynamicBitmapFont({
      fontFamily: 'TinyPage',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [
            { glyphId: 65, width: 90, height: 90, xOffset: 0, yOffset: 0, xAdvance: 32 },
          ],
          offsets: initial.offsets,
          sdfBitmaps: initial.sdfBitmaps,
          glyphPathsSvg: [''],
        },
      ],
      sdfSize: 64,
      pxRange: 4,
      lineHeight: 70,
      fontSize: 64,
      baseLineOffset: 50,
      pageWidth: 100,
      pageHeight: 100,
      upem: 2048,
      fontStore: store,
      fontStoreKey: key,
    });
    expect(result.font.pages.length).toBe(1);

    // Page is now nearly full at 100×100 with a 90×90 glyph. A second
    // 90×90 glyph forces a new row (height check) → new page.
    const allocator = store.getAtlasState(key)!.allocator;
    const extra = rgbaSliceBytes([{ w: 90, h: 90 }]);
    const appended = appendGlyphsToFont(
      result.font,
      allocator,
      {
        codepoints: [66],
        glyphIds: [66],
        metrics: [
          { glyphId: 66, width: 90, height: 90, xOffset: 0, yOffset: 0, xAdvance: 34 },
        ],
        offsets: extra.offsets,
        sdfBitmaps: extra.sdfBitmaps,
        glyphPathsSvg: [''],
      } as BakeSlice,
      100,
      100,
    );
    expect(appended).toBe(true);
    // New page was pushed onto font.pages and 'B' landed in it.
    expect(result.font.pages.length).toBe(2);
    const charB = (result.font as any).chars['B'];
    expect(charB).toBeDefined();
    expect(charB.page).toBe(1);
    // Per-glyph texture was constructed for the new page (PixiJS's BitmapText
    // pipe silently skips painting when charData.texture is missing).
    expect(charB.texture).toBeDefined();
  });

  it('grows `font.pages` to cover a pre-seeked allocator even when the append opens no new page (static-atlas seed regression)', () => {
    // Reproduces the bundled-static-atlas append bug: `seedStaticAtlasAtlasState`
    // hands `appendGlyphsToFont` an allocator that already `seekToNextPage`'d
    // past the static page 0, so `allocator.pageCount` (2) > `font.pages.length`
    // (1) BEFORE the append. A SMALL glyph that fits on the seeded page 1 opens
    // no NEW allocator page, so the old `postAllocPages > preAllocPages` grow
    // check skipped — and the blit hit a missing `font.pages[1]` → returned
    // false → forced the slow full-rebake fallback (Greek-in-Lobster → Inter
    // never painted; BUG D). The fix grows `font.pages` to `allocator.pageCount`
    // whenever the font has fewer pages.
    const initial = rgbaSliceBytes([{ w: 30, h: 40 }]);
    const result = buildDynamicBitmapFont({
      fontFamily: 'StaticSeed',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [{ glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 }],
          offsets: initial.offsets,
          sdfBitmaps: initial.sdfBitmaps,
          glyphPathsSvg: [''],
        },
      ],
      sdfSize: 64,
      pxRange: 4,
      lineHeight: 70,
      fontSize: 64,
      baseLineOffset: 50,
      pageWidth: 512,
      pageHeight: 512,
      upem: 2048,
    });
    expect(result.font.pages.length).toBe(1);

    // Simulate the seed: a fresh allocator skipped past page 0 (the externally
    // built static page). pageCount is now 2 while font.pages still has 1.
    const seededAllocator = new AtlasPageAllocator({ pageWidth: 512, pageHeight: 512 });
    seededAllocator.seekToNextPage();
    expect(seededAllocator.pageCount).toBe(2);

    // A small glyph fits comfortably on the seeded page 1 — opens NO new page.
    const extra = rgbaSliceBytes([{ w: 30, h: 40 }]);
    const appended = appendGlyphsToFont(
      result.font,
      seededAllocator,
      {
        codepoints: [0x39e], // Greek Ξ — the fallback-route codepoint from the repro
        glyphIds: [0x39e],
        metrics: [{ glyphId: 0x39e, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 34 }],
        offsets: extra.offsets,
        sdfBitmaps: extra.sdfBitmaps,
        glyphPathsSvg: [''],
      } as BakeSlice,
      512,
      512,
    );
    // Before the fix this returned false (missing font.pages[1]).
    expect(appended).toBe(true);
    // font.pages grew to cover the seeded page 1, and Ξ landed on it.
    expect(result.font.pages.length).toBe(2);
    const charXi = (result.font as any).chars[String.fromCodePoint(0x39e)];
    expect(charXi).toBeDefined();
    expect(charXi.page).toBe(1);
    expect(charXi.texture).toBeDefined();
  });

  it('throws when slice codepoints/glyphIds lengths disagree', () => {
    const store = createSdfBitmapFontStore();
    const key = { family: 'append-mismatch', fontHash: 'append-mismatch', weight: 400, italic: false, axesKey: '' };
    const initial = rgbaSliceBytes([{ w: 30, h: 40 }]);
    const result = buildDynamicBitmapFont({
      fontFamily: 'Append-Mismatch',
      slices: [
        {
          codepoints: [65],
          glyphIds: [65],
          metrics: [
            { glyphId: 65, width: 30, height: 40, xOffset: 0, yOffset: 0, xAdvance: 32 },
          ],
          offsets: initial.offsets,
          sdfBitmaps: initial.sdfBitmaps,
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
      fontStore: store,
      fontStoreKey: key,
    });
    const allocator = store.getAtlasState(key)!.allocator;
    expect(() =>
      appendGlyphsToFont(
        result.font,
        allocator,
        {
          codepoints: [66, 67],
          glyphIds: [66],
          metrics: [
            { glyphId: 66, width: 28, height: 42, xOffset: 0, yOffset: 0, xAdvance: 34 },
          ],
          offsets: new Uint32Array([0]),
          sdfBitmaps: makeRgbaBuffer(28 * 42 * 4),
          glyphPathsSvg: [''],
        } as BakeSlice,
        2048,
        2048,
      ),
    ).toThrow(/length mismatch/);
  });
});
