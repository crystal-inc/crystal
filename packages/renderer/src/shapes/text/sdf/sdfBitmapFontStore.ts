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
 * Default LRU cap for the font store. See file header for the GPU budget
 * derivation — 8 entries × 16MB/atlas = 128MB worst case for fonts, leaving
 * the rest of the GPU budget for canvas framebuffers, user images, and
 * component instance snapshots.
 *
 * Exported so the test suite can pin the budget and so apps that know they
 * need more (large enterprise design system catalogues) can lift the cap
 * explicitly via `createSdfBitmapFontStore({ maxEntries })`.
 */
export const DEFAULT_MAX_FONT_ENTRIES = 8;

/**
 * Defer the GPU destroy of a replaced font by this many milliseconds. After
 * Cache.set replaces the BitmapFont under a given key, every live BitmapText
 * sprite that references the OLD font is marked for rebuild via the MSDF
 * registry's `onMsdfRegistered` listener (which sets `TextShape.dirty`).
 * TextShape's `recompute` then runs on the NEXT rAF tick (~16ms) and the
 * old sprites get detached + destroyed in `clearSprites`. After that the
 * old BitmapFont has no live readers and is safe to release.
 *
 * 500ms is ~30 rAF frames at 60Hz — generous headroom even when the tab is
 * background-throttled or a TextShape's recompute is gated by another
 * dirty flag. If a sprite somehow hasn't been rebuilt by then, it would
 * paint with a destroyed texture for ONE frame (transparent / white)
 * before its own next recompute fixes it — visible glitch, not a crash.
 *
 * Exported for tests that need to assert the destroy happens.
 */
export const DESTROY_AFTER_REPLACE_MS = 500;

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
 * GPU budget:
 *   - Each BitmapFont owns a 2048×2048 RGBA8 atlas page = 16MB GPU.
 *   - Default cap 8 entries = 128MB worst case for fonts.
 *   - Leaves headroom for user images, instance snapshots, canvas
 *     framebuffer, and other browser tabs on shared-GPU low-end hardware
 *     (Intel iGPUs, Chromebooks, base-spec Macs).
 *
 * GPU teardown:
 *   - `set()` replacing a font: schedules the OLD font's `destroy()` after
 *     a short delay so live BitmapText sprites have time to swap to the
 *     new font via TextShape's `onMsdfRegistered` recompute path.
 *   - `setPaths()` replacing paths: no GPU resource to release (paths are
 *     plain strings).
 *   - LRU eviction: same deferred destroy — even when nothing has rebuilt
 *     the sprite recently, deferring is harmless and matches `set()`'s
 *     contract.
 *   - `destroy()`: synchronous destroy of every entry; called on
 *     workspace close.
 */
export function createSdfBitmapFontStore(opts: { maxEntries?: number } = {}): SdfBitmapFontStore {
  const max = opts.maxEntries ?? DEFAULT_MAX_FONT_ENTRIES;
  // Map preserves insertion order — re-insert on touch to track recency.
  const cache = new Map<string, SdfFontEntry>();

  /**
   * Defer-destroy a BitmapFont once it's been removed from the cache.
   * `setTimeout` (not rAF) so the delay still elapses when the tab is
   * background-throttled — better to release GPU memory eventually than to
   * leak forever. The 500ms gap covers the recompute swap window; see
   * `DESTROY_AFTER_REPLACE_MS` for the reasoning.
   */
  function deferDestroy(font: BitmapFont): void {
    setTimeout(() => {
      try {
        font.destroy();
      } catch {
        // Already destroyed (e.g. a test called destroy() synchronously
        // before the timer fired) — swallow rather than crash the timer
        // callback and lose other in-flight teardowns.
      }
    }, DESTROY_AFTER_REPLACE_MS);
  }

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
          // Deferred destroy — even on LRU eviction, sprites may still be
          // mid-frame referencing the evicted font's textures.
          if (oldest.font) deferDestroy(oldest.font);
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
      // Replacement on the SAME key (typical: a re-bake landed). Schedule
      // the old font's destroy after the swap window so sprites have time
      // to rebuild via the MSDF registry's onMsdfRegistered listener →
      // TextShape.dirty → next-frame recompute. Without the defer, live
      // sprites would sample a destroyed texture and paint transparent.
      // Without the destroy at all (the previous behaviour), every re-bake
      // leaked one 16MB GPU atlas page until tab close.
      if (entry.font && entry.font !== font) {
        deferDestroy(entry.font);
      }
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
      // Synchronous destroy — workspace close is the one path where we
      // KNOW no live sprite still references these fonts (the engine + all
      // TextShape instances have been torn down by the time the store's
      // destroy() runs).
      for (const entry of cache.values()) {
        entry.font?.destroy();
      }
      cache.clear();
    },
  };
}
