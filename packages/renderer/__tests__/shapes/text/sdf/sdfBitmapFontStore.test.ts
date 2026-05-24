import { describe, it, expect, vi } from 'vitest';
import { createSdfBitmapFontStore } from '../../../../src/shapes/text/sdf/sdfBitmapFontStore';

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
