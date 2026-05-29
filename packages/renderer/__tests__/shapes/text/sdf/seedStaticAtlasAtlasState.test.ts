import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('pixi.js', () => {
  const _store = new Map<string, unknown>();
  const Cache = {
    set: vi.fn((key: string, value: unknown) => _store.set(key, value)),
    has: vi.fn((key: string) => _store.has(key)),
    get: vi.fn((key: string) => _store.get(key)),
    remove: vi.fn((key: string) => _store.delete(key)),
    _reset: () => _store.clear(),
  };
  return { Cache };
});

import { Cache } from 'pixi.js';
import { seedStaticAtlasAtlasState } from '../../../../src/shapes/text/sdf/seedStaticAtlasAtlasState';
import { createSdfBitmapFontStore } from '../../../../src/shapes/text/sdf/sdfBitmapFontStore';

beforeEach(() => {
  (Cache as unknown as { _reset: () => void })._reset();
});

// Static-atlas BitmapFont stand-in. Carries the only fields the seeder reads:
// `pages[0].texture.source.{pixelWidth, pixelHeight}`. PixiJS exposes these on
// every source class; the seeder uses them to derive page dimensions for the
// allocator without round-tripping through the original JSON.
function makeFakeStaticFont(opts: {
  pixelWidth: number;
  pixelHeight: number;
  pageCount?: number;
}): unknown {
  const source = {
    pixelWidth: opts.pixelWidth,
    pixelHeight: opts.pixelHeight,
    width: opts.pixelWidth,
    height: opts.pixelHeight,
  };
  return {
    pages: Array.from({ length: opts.pageCount ?? 1 }, () => ({
      texture: { source },
    })),
  };
}

describe('seedStaticAtlasAtlasState', () => {
  const KEY = { family: 'Inter', fontHash: 'abc', weight: 400, italic: false, axesKey: '' };

  it('seeds atlasState with an allocator that skips page 0 so the next append lands on page 1', () => {
    const font = makeFakeStaticFont({ pixelWidth: 256, pixelHeight: 256 });
    Cache.set('Inter-400-normal-MSDF-bitmap', font);
    const store = createSdfBitmapFontStore();

    const seeded = seedStaticAtlasAtlasState({
      store,
      fontStoreKey: KEY,
      bitmapFontFamily: 'Inter-400-normal-MSDF',
    });

    expect(seeded).toBe(true);
    const state = store.getAtlasState(KEY);
    expect(state).not.toBeNull();
    expect(state!.pageWidth).toBe(256);
    expect(state!.pageHeight).toBe(256);
    // First allocation must land on page 1 — page 0 is owned by the static
    // atlas and re-allocating into it would clobber the bundled glyphs.
    const rect = state!.allocator.allocCell(40, 30);
    expect(rect.pageIndex).toBe(1);
  });

  it('skips ALL static pages of a MULTI-PAGE atlas so the first append lands on page N', () => {
    // Real-script Inter ships ~3-4 static pages. The allocator must advance
    // once per static page; seeking only once would let the first append
    // clobber static pages 1..N-1.
    const font = makeFakeStaticFont({ pixelWidth: 1024, pixelHeight: 1024, pageCount: 3 });
    Cache.set('Inter-400-normal-MSDF-bitmap', font);
    const store = createSdfBitmapFontStore();

    seedStaticAtlasAtlasState({
      store,
      fontStoreKey: KEY,
      bitmapFontFamily: 'Inter-400-normal-MSDF',
    });

    const rect = store.getAtlasState(KEY)!.allocator.allocCell(40, 30);
    expect(rect.pageIndex).toBe(3);
  });

  it('returns false (no-op) when the BitmapFont is not in PixiJS Cache', () => {
    const store = createSdfBitmapFontStore();
    const seeded = seedStaticAtlasAtlasState({
      store,
      fontStoreKey: KEY,
      bitmapFontFamily: 'Inter-400-normal-MSDF',
    });
    expect(seeded).toBe(false);
    expect(store.getAtlasState(KEY)).toBeNull();
  });

  it('returns false (no-op) when atlasState is already present for the key (avoids clobbering runtime state)', () => {
    const font = makeFakeStaticFont({ pixelWidth: 256, pixelHeight: 256 });
    Cache.set('Inter-400-normal-MSDF-bitmap', font);
    const store = createSdfBitmapFontStore();

    expect(
      seedStaticAtlasAtlasState({
        store,
        fontStoreKey: KEY,
        bitmapFontFamily: 'Inter-400-normal-MSDF',
      }),
    ).toBe(true);

    const stateBefore = store.getAtlasState(KEY);
    const seeded2 = seedStaticAtlasAtlasState({
      store,
      fontStoreKey: KEY,
      bitmapFontFamily: 'Inter-400-normal-MSDF',
    });
    expect(seeded2).toBe(false);
    // Same allocator instance — the second call didn't overwrite the first.
    expect(store.getAtlasState(KEY)).toBe(stateBefore);
  });

  it('makes tryAppendNewCodepoints succeed via the page-grow path', () => {
    // Integration shape: the bug we are fixing — after seeding the
    // atlasState, the append path must NOT bail on `no-atlasState`. We can
    // exercise the store-side check here without spinning up the worker.
    const font = makeFakeStaticFont({ pixelWidth: 256, pixelHeight: 256 });
    Cache.set('Inter-400-normal-MSDF-bitmap', font);
    const store = createSdfBitmapFontStore();

    seedStaticAtlasAtlasState({
      store,
      fontStoreKey: KEY,
      bitmapFontFamily: 'Inter-400-normal-MSDF',
    });

    expect(store.getAtlasState(KEY)).not.toBeNull();
    expect(store.get(KEY)).toBe(font);
  });

  it('also commits an empty path map so the append path can merge new paths in', () => {
    // Without an entry in the paths slot, `tryAppendNewCodepoints`' read-
    // modify-write of the path map would race the very first setPaths call
    // (`getPaths` returning null and then committing fresh). Seeding an
    // empty Map makes the data structure consistent from the start —
    // strokes on subsequently-appended codepoints will land in this Map.
    const font = makeFakeStaticFont({ pixelWidth: 256, pixelHeight: 256 });
    Cache.set('Inter-400-normal-MSDF-bitmap', font);
    const store = createSdfBitmapFontStore();

    seedStaticAtlasAtlasState({
      store,
      fontStoreKey: KEY,
      bitmapFontFamily: 'Inter-400-normal-MSDF',
    });

    const paths = store.getPaths(KEY);
    expect(paths).not.toBeNull();
    expect(paths!.size).toBe(0);
  });
});
