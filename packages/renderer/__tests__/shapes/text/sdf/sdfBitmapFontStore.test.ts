import { describe, it, expect, vi } from 'vitest';
import { createSdfBitmapFontStore } from '../../../../src/shapes/text/sdf/sdfBitmapFontStore';
import type { BitmapFont } from 'pixi.js';

describe('sdfBitmapFontStore', () => {
  it('stores and retrieves a BitmapFont by (fontHash, weight, italic, axesKey) key', () => {
    const store = createSdfBitmapFontStore({ maxEntries: 4 });
    const fakeFont: any = { destroy: vi.fn() };
    store.set({ fontHash: 'abc', weight: 400, italic: false, axesKey: '' }, fakeFont);
    expect(store.get({ fontHash: 'abc', weight: 400, italic: false, axesKey: '' })).toBe(fakeFont);
  });
  it('returns null for missing key', () => {
    const store = createSdfBitmapFontStore({ maxEntries: 4 });
    expect(store.get({ fontHash: 'xxx', weight: 400, italic: false, axesKey: '' })).toBeNull();
  });
  it('LRU evicts the oldest entry when maxEntries reached, calling destroy on it', () => {
    const store = createSdfBitmapFontStore({ maxEntries: 2 });
    const a: any = { destroy: vi.fn() };
    const b: any = { destroy: vi.fn() };
    const c: any = { destroy: vi.fn() };
    store.set({ fontHash: 'a', weight: 400, italic: false, axesKey: '' }, a);
    store.set({ fontHash: 'b', weight: 400, italic: false, axesKey: '' }, b);
    store.set({ fontHash: 'c', weight: 400, italic: false, axesKey: '' }, c);
    expect(a.destroy).toHaveBeenCalled();
    expect(b.destroy).not.toHaveBeenCalled();
    expect(c.destroy).not.toHaveBeenCalled();
  });
  it('get re-promotes to MRU position', () => {
    const store = createSdfBitmapFontStore({ maxEntries: 2 });
    const a: any = { destroy: vi.fn() };
    const b: any = { destroy: vi.fn() };
    const c: any = { destroy: vi.fn() };
    store.set({ fontHash: 'a', weight: 400, italic: false, axesKey: '' }, a);
    store.set({ fontHash: 'b', weight: 400, italic: false, axesKey: '' }, b);
    store.get({ fontHash: 'a', weight: 400, italic: false, axesKey: '' });  // promote a
    store.set({ fontHash: 'c', weight: 400, italic: false, axesKey: '' }, c);  // should evict b, not a
    expect(b.destroy).toHaveBeenCalled();
    expect(a.destroy).not.toHaveBeenCalled();
  });
});

function fakeFont(): BitmapFont {
  return { destroy: vi.fn() } as unknown as BitmapFont;
}
const key1 = { fontHash: 'roboto', weight: 400, italic: false, axesKey: '' };
const key2 = { fontHash: 'inter', weight: 700, italic: true, axesKey: '' };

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
    expect(fontA.destroy).toHaveBeenCalledTimes(1);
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
