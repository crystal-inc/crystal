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
  /**
   * Font's units-per-em (Inter/Roboto = 2048, Pacifico = 1000, …). Stored
   * alongside the BitmapFont so the stroke renderer's design-units →
   * pixels conversion uses the right scale per font. Null when no upem
   * info has been committed yet (e.g. paths landed but `set()` for the
   * font hasn't run).
   */
  upem: number | null;
}

export interface SdfBitmapFontStore {
  get(key: SdfFontKey): BitmapFont | null;
  set(key: SdfFontKey, font: BitmapFont, upem?: number): void;
  /**
   * Per-font glyph paths (codepoint → SVG path string from HarfBuzz).
   * Populated by the dynamic SDF prewarm at bake time and consumed by the
   * stroke renderer. Returns `null` when the font key has no path data
   * (e.g. before the bake completes).
   */
  getPaths(key: SdfFontKey): ReadonlyMap<number, string> | null;
  /**
   * Per-font upem (e.g. 2048 for Inter/Roboto). Returns `null` when no
   * `set` has yet committed the value — callers fall back to a default.
   * Read by the stroke renderer alongside `getPaths` so paths render at
   * the right pixel scale.
   */
  getUpem(key: SdfFontKey): number | null;
  setPaths(key: SdfFontKey, codepointToPath: ReadonlyMap<number, string>, upem?: number): void;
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
      entry = { font: null, paths: null, upem: null };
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
    set(key, font, upem) {
      const str = keyToStr(key);
      const entry = getOrCreateEntry(str);
      // Replace WITHOUT destroying the prior font. `sdfFontBuilder` does
      // the same on re-bake — destroying a BitmapFont releases its GPU
      // page textures, and any live BitmapText sprite still referencing
      // those pages would paint as fully-transparent (zero-alpha sampling)
      // until the next TextShape.buildSprites pass swaps the reference.
      // The old BitmapFont floats until GC; eviction (LRU cap exceeded)
      // is the ONLY path that calls destroy, and the budgeted cache
      // (32 entries) caps the worst-case leak. A per-font ref count is
      // the proper teardown — tracked as a follow-up.
      entry.font = font;
      if (upem !== undefined) entry.upem = upem;
      promote(str);
    },
    getPaths(key) {
      return promote(keyToStr(key))?.paths ?? null;
    },
    getUpem(key) {
      return promote(keyToStr(key))?.upem ?? null;
    },
    setPaths(key, codepointToPath, upem) {
      const str = keyToStr(key);
      const entry = getOrCreateEntry(str);
      entry.paths = new Map(codepointToPath);
      if (upem !== undefined) entry.upem = upem;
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
