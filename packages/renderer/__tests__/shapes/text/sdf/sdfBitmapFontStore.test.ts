import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createSdfBitmapFontStore,
  DEFAULT_MAX_FONT_ENTRIES,
  DESTROY_AFTER_REPLACE_MS,
} from '../../../../src/shapes/text/sdf/sdfBitmapFontStore';
import type { BitmapFont } from 'pixi.js';

describe('sdfBitmapFontStore', () => {
  // Eviction + replace destroys are deferred via setTimeout so live
  // BitmapText sprites can swap their references before GPU pages get
  // released. Fake timers let us assert both halves of the contract
  // (NOT-yet-destroyed before the window, destroyed after).
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores and retrieves a BitmapFont by (fontHash, weight, italic, axesKey) key', () => {
    const store = createSdfBitmapFontStore({ maxEntries: 4 });
    const fakeFont: any = { destroy: vi.fn() };
    store.set({ family: 'roboto', fontHash: 'abc', weight: 400, italic: false, axesKey: '' }, fakeFont);
    expect(store.get({ family: 'roboto', fontHash: 'abc', weight: 400, italic: false, axesKey: '' })).toBe(fakeFont);
  });
  it('returns null for missing key', () => {
    const store = createSdfBitmapFontStore({ maxEntries: 4 });
    expect(store.get({ family: 'roboto', fontHash: 'xxx', weight: 400, italic: false, axesKey: '' })).toBeNull();
  });
  it('LRU evicts the oldest entry when maxEntries reached, deferring destroy on it', () => {
    const store = createSdfBitmapFontStore({ maxEntries: 2 });
    const a: any = { destroy: vi.fn() };
    const b: any = { destroy: vi.fn() };
    const c: any = { destroy: vi.fn() };
    store.set({ family: 'roboto', fontHash: 'a', weight: 400, italic: false, axesKey: '' }, a);
    store.set({ family: 'roboto', fontHash: 'b', weight: 400, italic: false, axesKey: '' }, b);
    store.set({ family: 'roboto', fontHash: 'c', weight: 400, italic: false, axesKey: '' }, c);
    // Evicted but not destroyed yet — live sprites might still reference it.
    expect(a.destroy).not.toHaveBeenCalled();
    // After the swap window, the destroy fires.
    vi.advanceTimersByTime(DESTROY_AFTER_REPLACE_MS);
    expect(a.destroy).toHaveBeenCalledTimes(1);
    expect(b.destroy).not.toHaveBeenCalled();
    expect(c.destroy).not.toHaveBeenCalled();
  });
  it('get re-promotes to MRU position', () => {
    const store = createSdfBitmapFontStore({ maxEntries: 2 });
    const a: any = { destroy: vi.fn() };
    const b: any = { destroy: vi.fn() };
    const c: any = { destroy: vi.fn() };
    store.set({ family: 'roboto', fontHash: 'a', weight: 400, italic: false, axesKey: '' }, a);
    store.set({ family: 'roboto', fontHash: 'b', weight: 400, italic: false, axesKey: '' }, b);
    store.get({ family: 'roboto', fontHash: 'a', weight: 400, italic: false, axesKey: '' });  // promote a
    store.set({ family: 'roboto', fontHash: 'c', weight: 400, italic: false, axesKey: '' }, c);  // should evict b, not a
    vi.advanceTimersByTime(DESTROY_AFTER_REPLACE_MS);
    expect(b.destroy).toHaveBeenCalled();
    expect(a.destroy).not.toHaveBeenCalled();
  });
  it('set replacing a font defers destroy of the old font (re-bake leak fix)', () => {
    const store = createSdfBitmapFontStore();
    const oldFont: any = { destroy: vi.fn() };
    const newFont: any = { destroy: vi.fn() };
    const key = { family: 'roboto', fontHash: 'roboto', weight: 400, italic: false, axesKey: '' };
    store.set(key, oldFont);
    store.set(key, newFont);
    // Old font NOT destroyed yet — sprites may still reference it.
    expect(oldFont.destroy).not.toHaveBeenCalled();
    // After the window, the old font's GPU page is released.
    vi.advanceTimersByTime(DESTROY_AFTER_REPLACE_MS);
    expect(oldFont.destroy).toHaveBeenCalledTimes(1);
    expect(newFont.destroy).not.toHaveBeenCalled();
  });
  it('default LRU cap matches the documented GPU budget', () => {
    // 16 entries × dynamic-page-sized atlases (~1-4MB typical) = ~16-64MB
    // realistic; the 16MB worst-case-per-atlas yields 256MB ceiling.
    expect(DEFAULT_MAX_FONT_ENTRIES).toBe(16);
  });

  it('LRU eviction fires onEvict callback with the evicted key', () => {
    const evicted: Array<{ family: string; hash: string }> = [];
    const store = createSdfBitmapFontStore({
      maxEntries: 1,
      onEvict: (k) => evicted.push({ family: k.family, hash: k.fontHash }),
    });
    const a: any = { destroy: vi.fn() };
    const b: any = { destroy: vi.fn() };
    store.set({ family: 'A', fontHash: 'a', weight: 400, italic: false, axesKey: '' }, a);
    store.set({ family: 'B', fontHash: 'b', weight: 400, italic: false, axesKey: '' }, b);
    expect(evicted).toEqual([{ family: 'A', hash: 'a' }]);
  });

  it('scheduleDeferredDestroy fires destroy after the deferral window', () => {
    const store = createSdfBitmapFontStore();
    const font: any = { destroy: vi.fn() };
    store.scheduleDeferredDestroy(font);
    expect(font.destroy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DESTROY_AFTER_REPLACE_MS);
    expect(font.destroy).toHaveBeenCalledTimes(1);
  });

  it('scheduleDeferredDestroy dedups against the same font reference', () => {
    const store = createSdfBitmapFontStore();
    const font: any = { destroy: vi.fn() };
    store.scheduleDeferredDestroy(font);
    store.scheduleDeferredDestroy(font);
    store.scheduleDeferredDestroy(font);
    vi.advanceTimersByTime(DESTROY_AFTER_REPLACE_MS);
    // Even though the schedule was called three times, the font is
    // destroyed once — the first schedule wins.
    expect(font.destroy).toHaveBeenCalledTimes(1);
  });

  it('store.destroy cancels pending deferred-destroy timers', () => {
    const store = createSdfBitmapFontStore();
    const font: any = { destroy: vi.fn() };
    store.scheduleDeferredDestroy(font);
    store.destroy();
    vi.advanceTimersByTime(DESTROY_AFTER_REPLACE_MS * 2);
    // The timer was cancelled by store.destroy — destroy never fires from
    // the scheduled path. (The synchronous teardown inside destroy() only
    // runs against cached entries, not externally-scheduled fonts.)
    expect(font.destroy).not.toHaveBeenCalled();
  });
});

function fakeFont(): BitmapFont {
  return { destroy: vi.fn() } as unknown as BitmapFont;
}
const key1 = { family: 'roboto', fontHash: 'roboto', weight: 400, italic: false, axesKey: '' };
const key2 = { family: 'roboto', fontHash: 'inter', weight: 700, italic: true, axesKey: '' };

describe('sdfBitmapFontStore - path support', () => {
  it('getPaths returns null for keys without paths', () => {
    const store = createSdfBitmapFontStore();
    expect(store.getPaths(key1)).toBeNull();
  });

  it('setPaths stores a codepoint->path map retrievable via getPaths', () => {
    const store = createSdfBitmapFontStore();
    store.setPaths(key1, new Map([[65, 'M A Z'], [66, 'M B Z']]));
    const paths = store.getPaths(key1);
    expect(paths).not.toBeNull();
    expect(paths!.get(65)).toBe('M A Z');
    expect(paths!.get(66)).toBe('M B Z');
  });

  it('keeps font and paths coupled - eviction drops both atomically', () => {
    vi.useFakeTimers();
    try {
      const store = createSdfBitmapFontStore({ maxEntries: 1 });
      const fontA = fakeFont();
      const fontB = fakeFont();
      store.set(key1, fontA);
      store.setPaths(key1, new Map([[65, 'A']]));
      // Insert a SECOND font - must evict key1 (font + paths).
      store.set(key2, fontB);
      expect(store.get(key1)).toBeNull();
      expect(store.getPaths(key1)).toBeNull();
      expect(store.get(key2)).toBe(fontB);
      // Destroy is deferred via setTimeout — advance time to flush.
      vi.advanceTimersByTime(DESTROY_AFTER_REPLACE_MS);
      expect(fontA.destroy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('setPaths can be called BEFORE set (paths land for a key that hasnt had its font registered yet)', () => {
    const store = createSdfBitmapFontStore();
    store.setPaths(key1, new Map([[65, 'A']]));
    expect(store.getPaths(key1)).not.toBeNull();
    const font = fakeFont();
    store.set(key1, font);
    expect(store.get(key1)).toBe(font);
    expect(store.getPaths(key1)!.get(65)).toBe('A');
  });

  it('setPaths replaces previous paths for the same key (re-bake of a dynamic font with a new subset)', () => {
    const store = createSdfBitmapFontStore();
    store.setPaths(key1, new Map([[65, 'v1']]));
    store.setPaths(key1, new Map([[65, 'v2'], [66, 'B']]));
    expect(store.getPaths(key1)!.get(65)).toBe('v2');
    expect(store.getPaths(key1)!.get(66)).toBe('B');
  });
});

describe('sdfBitmapFontStore - atlas state support', () => {
  it('getAtlasState returns null for keys without atlas state', () => {
    const store = createSdfBitmapFontStore();
    expect(store.getAtlasState(key1)).toBeNull();
  });

  it('set stores an atlas state retrievable via getAtlasState', () => {
    const store = createSdfBitmapFontStore();
    const allocator = { allocCell: () => ({}), pageCount: 1 } as any;
    const atlasState = { allocator, pageWidth: 1024, pageHeight: 1024 };
    store.set(key1, fakeFont(), 2048, atlasState);
    const retrieved = store.getAtlasState(key1);
    expect(retrieved).not.toBeNull();
    expect(retrieved!.allocator).toBe(allocator);
    expect(retrieved!.pageWidth).toBe(1024);
    expect(retrieved!.pageHeight).toBe(1024);
  });

  it('set without atlasState preserves the prior atlasState (upem-only touch-up does not null it)', () => {
    const store = createSdfBitmapFontStore();
    const allocator = { allocCell: () => ({}), pageCount: 1 } as any;
    const atlasState = { allocator, pageWidth: 512, pageHeight: 512 };
    const font = fakeFont();
    store.set(key1, font, 2048, atlasState);
    // Re-set the SAME font with no atlasState argument — should NOT clobber.
    store.set(key1, font, 2048);
    expect(store.getAtlasState(key1)).not.toBeNull();
    expect(store.getAtlasState(key1)!.allocator).toBe(allocator);
  });

  it('findAtlasStateByFamily returns null when no entry matches', () => {
    const store = createSdfBitmapFontStore();
    expect(store.findAtlasStateByFamily('roboto', 400, false)).toBeNull();
  });

  it('findAtlasStateByFamily returns the atlasState for ANY entry matching (family, weight, italic), regardless of fontHash', () => {
    const store = createSdfBitmapFontStore();
    const allocator = { allocCell: () => ({}), pageCount: 1 } as any;
    const atlasState = { allocator, pageWidth: 256, pageHeight: 256 };
    // Seed under a fontHash that doesn't match the canonical lookup pattern —
    // mirrors the static-atlas bootstrap path where atlasState is keyed by
    // the canonical TTF's hash but the subset arrival path needs to find it
    // without knowing that hash.
    const canonicalKey = { family: 'inter', fontHash: 'canonical-hash', weight: 400, italic: false, axesKey: '' };
    store.set(canonicalKey, fakeFont(), 2048, atlasState);

    const found = store.findAtlasStateByFamily('inter', 400, false);
    expect(found).not.toBeNull();
    expect(found!.allocator).toBe(allocator);
    expect(found!.pageWidth).toBe(256);
  });

  it('findAtlasStateByFamily ignores entries with no atlasState (paths-only entries)', () => {
    const store = createSdfBitmapFontStore();
    store.setPaths(key1, new Map([[65, 'A']]));
    // key1 has paths but no atlasState yet — must not be returned.
    expect(store.findAtlasStateByFamily(key1.family, key1.weight, key1.italic)).toBeNull();
  });

  it('DEFAULT_MAX_FONT_ENTRIES falls in the dynamic cap range [8, 25]', () => {
    expect(DEFAULT_MAX_FONT_ENTRIES).toBeGreaterThanOrEqual(8);
    expect(DEFAULT_MAX_FONT_ENTRIES).toBeLessThanOrEqual(25);
  });
});
