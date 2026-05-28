import { describe, it, expect } from 'vitest';
import {
  decideFontCache,
  type SdfFontCacheState,
} from '../../../../src/shapes/text/sdf/sdfFontCacheDecision';

describe('decideFontCache', () => {
  it('first bake (no cache) → load', () => {
    const d = decideFontCache(null, 'font-a', [0x41, 0x42]);
    expect(d.action).toBe('load');
    expect([...d.nextLoadedCps].sort()).toEqual([0x41, 0x42]);
  });

  it('different fontKey → load (single-entry cache replaces, no aliasing)', () => {
    const cached: SdfFontCacheState = {
      fontKey: 'font-a',
      loadedCps: new Set([0x41, 0x42]),
    };
    const d = decideFontCache(cached, 'font-b', [0x43]);
    expect(d.action).toBe('load');
    // Replaced — only the new font's codepoints, not a union with font-a.
    expect([...d.nextLoadedCps]).toEqual([0x43]);
  });

  it('same fontKey + all codepoints already loaded → reuse (no re-parse)', () => {
    const cached: SdfFontCacheState = {
      fontKey: 'font-a',
      loadedCps: new Set([0x41, 0x42, 0x43]),
    };
    const d = decideFontCache(cached, 'font-a', [0x41, 0x43]);
    expect(d.action).toBe('reuse');
    // Unchanged loaded set.
    expect([...d.nextLoadedCps].sort()).toEqual([0x41, 0x42, 0x43]);
  });

  it('same fontKey + a new codepoint → widen (union of old + new)', () => {
    const cached: SdfFontCacheState = {
      fontKey: 'font-a',
      loadedCps: new Set([0x41, 0x42]),
    };
    const d = decideFontCache(cached, 'font-a', [0x42, 0x43]);
    expect(d.action).toBe('widen');
    expect([...d.nextLoadedCps].sort()).toEqual([0x41, 0x42, 0x43]);
  });

  it('same fontKey + empty request → reuse (nothing new)', () => {
    const cached: SdfFontCacheState = {
      fontKey: 'font-a',
      loadedCps: new Set([0x41]),
    };
    const d = decideFontCache(cached, 'font-a', []);
    expect(d.action).toBe('reuse');
    expect([...d.nextLoadedCps]).toEqual([0x41]);
  });

  it('does not mutate the cached loadedCps set on widen', () => {
    const loaded = new Set([0x41]);
    const cached: SdfFontCacheState = { fontKey: 'font-a', loadedCps: loaded };
    const d = decideFontCache(cached, 'font-a', [0x42]);
    expect(d.action).toBe('widen');
    // The input set is left untouched — the worker swaps in nextLoadedCps.
    expect([...loaded]).toEqual([0x41]);
    expect(d.nextLoadedCps).not.toBe(loaded);
  });
});
