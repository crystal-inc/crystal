import type { BitmapFont } from 'pixi.js';

export interface SdfFontKey {
  fontHash: string;
  weight: number;
  italic: boolean;
  axesKey: string;
}

interface SdfFontEntry {
  font: BitmapFont | null;
  paths: ReadonlyMap<number, string> | null;
}

export interface SdfBitmapFontStore {
  get(key: SdfFontKey): BitmapFont | null;
  set(key: SdfFontKey, font: BitmapFont): void;
  /**
   * Per-font glyph paths (codepoint → SVG path string from HarfBuzz).
   * Populated by the dynamic SDF prewarm at bake time and consumed by the
   * stroke renderer. Returns `null` when the font key has no path data
   * (e.g. static MSDF fonts where paths come from the lazy main-thread
   * HB extractor instead — see `staticPathExtractor`).
   */
  getPaths(key: SdfFontKey): ReadonlyMap<number, string> | null;
  setPaths(key: SdfFontKey, codepointToPath: ReadonlyMap<number, string>): void;
  destroy(): void;
}

function keyToStr(k: SdfFontKey): string {
  return `${k.fontHash}|${k.weight}|${k.italic ? 'italic' : 'normal'}|${k.axesKey}`;
}

/**
 * In-memory LRU registry of dynamic BitmapFonts + their HarfBuzz glyph
 * paths, keyed by (font, weight, italic, axes). Eviction drops font AND
 * paths in lockstep — they share an entry, so the two can never drift.
 *
 * Either `font` or `paths` may be null on a given entry: the bake pipeline
 * commits paths first (cheap string copy) and the font second (after
 * BitmapFont construction). Until the font lands, callers' `get()` sees
 * null but `getPaths()` returns the partial data — useful for the stroke
 * render path that can pre-tessellate even while the fill is still
 * waiting for the atlas page upload.
 *
 * GPU resources (`BitmapFont.destroy()`) release on eviction. Path strings
 * GC naturally with the entry.
 *
 * `maxEntries` default tuned for the SDF cost model from the architecture doc:
 * SDF tile regeneration is 5-15× more expensive than bitmap rasterization,
 * so we want a generous cache. 32 entries ≈ 8 fonts × 4 (weight × italic)
 * combinations, plenty for typical sessions.
 */
export function createSdfBitmapFontStore(opts: { maxEntries?: number } = {}): SdfBitmapFontStore {
  const max = opts.maxEntries ?? 32;
  // Map preserves insertion order — re-insert on touch to track recency.
  const cache = new Map<string, SdfFontEntry>();

  function getOrCreateEntry(str: string): SdfFontEntry {
    let entry = cache.get(str);
    if (!entry) {
      // Eviction check applies whenever we add a NEW key, regardless of
      // whether the trigger was set() or setPaths().
      if (cache.size >= max) {
        const oldestKey = cache.keys().next().value as string | undefined;
        if (oldestKey !== undefined) {
          const oldest = cache.get(oldestKey)!;
          cache.delete(oldestKey);
          oldest.font?.destroy();
        }
      }
      entry = { font: null, paths: null };
      cache.set(str, entry);
    }
    return entry;
  }

  function promote(str: string): SdfFontEntry | undefined {
    const entry = cache.get(str);
    if (!entry) return undefined;
    // delete + re-set = move to end (MRU).
    cache.delete(str);
    cache.set(str, entry);
    return entry;
  }

  return {
    get(key) {
      return promote(keyToStr(key))?.font ?? null;
    },
    set(key, font) {
      const str = keyToStr(key);
      const entry = getOrCreateEntry(str);
      if (entry.font && entry.font !== font) {
        entry.font.destroy();
      }
      entry.font = font;
      promote(str);
    },
    getPaths(key) {
      return promote(keyToStr(key))?.paths ?? null;
    },
    setPaths(key, codepointToPath) {
      const str = keyToStr(key);
      const entry = getOrCreateEntry(str);
      entry.paths = new Map(codepointToPath);
      promote(str);
    },
    destroy() {
      for (const entry of cache.values()) {
        entry.font?.destroy();
      }
      cache.clear();
    },
  };
}
