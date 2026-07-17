import type { BitmapFont } from 'pixi.js';
import type { AtlasPageAllocator } from './atlasPageAllocator';
import { calculateActiveFontCap } from '../harfbuzzjs/calculateActiveFontCap';

export interface SdfFontKey {
  /**
   * CSS font-family name (e.g. `'Inter'`, `'Roboto'`). Kept on the key so
   * the LRU's eviction callback can unregister the entry from PixiJS's
   * Cache and the MSDF registry without an extra side-channel lookup —
   * both downstream consumers index by family name, not by buffer hash.
   */
  family: string;
  /** SHA-256 hash of the source TTF buffer — disambiguates concurrent registrations under the same family. */
  fontHash: string;
  weight: number;
  italic: boolean;
  axesKey: string;
}

/**
 * Build an `SdfFontKey` with the empty `axesKey` sentinel — the one shape every
 * current call site uses (msdfgen-wasm doesn't honor axes yet, so the bake is
 * always the font's default configuration). Centralizes the `axesKey: ''`
 * literal so the sentinel has a single definition; once axis-aware baking lands,
 * the per-axis key only needs threading here.
 */
export function sdfFontKeyForHash(
  family: string,
  fontHash: string,
  weight: number,
  italic: boolean,
): SdfFontKey {
  return { family, fontHash, weight, italic, axesKey: '' };
}

/**
 * Atlas state carried alongside a BitmapFont entry. Lets the observer-driven
 * incremental append path (`appendGlyphsToFont`) extend an existing font's
 * atlas without re-baking from scratch. `allocator` holds the row cursor;
 * `pageWidth` / `pageHeight` match the dimensions the original bake used so
 * the append blit math lines up.
 */
interface SdfFontAtlasState {
  allocator: AtlasPageAllocator;
  pageWidth: number;
  pageHeight: number;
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
  /**
   * Atlas allocator + page dimensions for incremental append. Null when no
   * font has been built yet (paths-only entries) or when the entry's
   * allocator hasn't been committed (callers that didn't pass one through
   * `set()`).
   */
  atlasState: SdfFontAtlasState | null;
}

export interface SdfBitmapFontStore {
  get(key: SdfFontKey): BitmapFont | null;
  set(key: SdfFontKey, font: BitmapFont, upem?: number, atlasState?: SdfFontAtlasState): void;
  /**
   * Schedule a deferred destroy for `font` after `DESTROY_AFTER_REPLACE_MS`.
   * Tracks the timer handle so `store.destroy()` can flush it — without
   * that bookkeeping, the timer would fire AFTER the store is torn down
   * and `font.destroy()` would crash on already-destroyed GPU pages.
   *
   * Idempotent against repeated calls with the SAME font reference (the
   * earliest scheduled timer wins; later schedules become no-ops).
   * Centralizes the deferred-destroy policy so the cache-replacement path
   * (sdfFontBuilder.ts / loadStaticMsdfAtlas.ts) doesn't need its own
   * untracked setTimeout.
   */
  scheduleDeferredDestroy(font: BitmapFont): void;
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
  /**
   * Atlas state (row-cursor allocator + page dimensions) so the
   * sdfReBakeObserver can attempt an incremental `appendGlyphsToFont`
   * instead of triggering a full rebake when a user types a new
   * codepoint. Returns `null` when no font has been built for this key,
   * or when the entry was committed without atlas state.
   */
  getAtlasState(key: SdfFontKey): SdfFontAtlasState | null;
  /**
   * Find any atlasState whose entry matches the given (family, weight,
   * italic) tuple — regardless of the entry's fontHash. Used when a new
   * subset binary registers for a tuple that already has a BitmapFont in
   * PixiJS's Cache (the subset's hash differs from the canonical's, but
   * both contribute glyphs to the same shared BitmapFont). Without this
   * fallback, a subset arrival would route through the full-rebuild path
   * and clobber the existing BitmapFont (and its bundled glyphs).
   */
  findAtlasStateByFamily(family: string, weight: number, italic: boolean): SdfFontAtlasState | null;
  setPaths(key: SdfFontKey, codepointToPath: ReadonlyMap<number, string>, upem?: number): void;
  destroy(): void;
}

function keyToStr(k: SdfFontKey): string {
  // `family` is excluded from the str key because it's redundant with
  // `fontHash` (each TTF buffer has a unique hash regardless of which CSS
  // family name it's registered under). Including it would split entries
  // unnecessarily and miss cache hits when the same buffer is re-registered.
  return `${k.fontHash}|${k.weight}|${k.italic ? 'italic' : 'normal'}|${k.axesKey}`;
}

/**
 * Default LRU cap for the font store, sized to the device's available
 * memory via `calculateActiveFontCap` (mobile 2GB → 8; desktop 4GB → 16;
 * workstation 8GB+ → 25). Apps that know they need a different budget
 * pass `createSdfBitmapFontStore({ maxEntries })` explicitly.
 */
export const DEFAULT_MAX_FONT_ENTRIES = calculateActiveFontCap();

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
interface CreateSdfBitmapFontStoreOpts {
  maxEntries?: number;
  /**
   * Fires when the LRU evicts an entry. Caller uses this to drop the
   * BitmapFont from PixiJS's global Cache and remove the entry from the
   * MSDF registry so subsequent renders find `hasMsdfFont === false` and
   * either fall back via FOUT-mitigation or re-trigger a bake by going
   * through `ensureFontLoaded` again. Without this hook, PixiJS's Cache
   * keeps holding the (about-to-be-destroyed) BitmapFont reference and
   * BitmapText lookups would silently sample destroyed textures.
   *
   * Fires BEFORE the deferred destroy timer starts, so the callback can
   * synchronously drop external references before the GPU pages release.
   */
  onEvict?: (key: SdfFontKey) => void;
}

export function createSdfBitmapFontStore(opts: CreateSdfBitmapFontStoreOpts = {}): SdfBitmapFontStore {
  const max = opts.maxEntries ?? DEFAULT_MAX_FONT_ENTRIES;
  const onEvict = opts.onEvict;
  // Map preserves insertion order — re-insert on touch to track recency.
  // The value carries the SdfFontKey alongside the font so the eviction
  // callback can pass it back to the caller without re-parsing the str key.
  const cache = new Map<string, { entry: SdfFontEntry; key: SdfFontKey }>();

  // Tracks every in-flight deferred-destroy timer so `destroy()` can
  // cancel them. Without this, a workspace close while a re-bake's
  // deferred destroy is still pending would let the timer fire AFTER the
  // store + its consumers have torn down — `font.destroy()` would either
  // crash on already-destroyed GPU pages or release pages a future
  // workspace open is about to reuse.
  //
  // The `BitmapFont` reference dedups schedules: if the SAME font is
  // scheduled twice (e.g. sdfFontBuilder routes through this from the
  // Cache.set replace path AND `set(key, font)` also fires a defer on the
  // same prior font), only the first schedule actually defers; the
  // second short-circuits.
  const pendingDestroyTimers = new Set<ReturnType<typeof setTimeout>>();
  const scheduledFonts = new WeakSet<BitmapFont>();

  /**
   * Defer-destroy a BitmapFont once it's been removed from the cache.
   * `setTimeout` (not rAF) so the delay still elapses when the tab is
   * background-throttled — better to release GPU memory eventually than to
   * leak forever. The 500ms gap covers the recompute swap window; see
   * `DESTROY_AFTER_REPLACE_MS` for the reasoning.
   */
  function deferDestroy(font: BitmapFont): void {
    if (scheduledFonts.has(font)) return;
    scheduledFonts.add(font);
    const handle = setTimeout(() => {
      pendingDestroyTimers.delete(handle);
      try {
        font.destroy();
      } catch {
        // Already destroyed (e.g. a test called destroy() synchronously
        // before the timer fired) — swallow rather than crash the timer
        // callback and lose other in-flight teardowns.
      }
    }, DESTROY_AFTER_REPLACE_MS);
    pendingDestroyTimers.add(handle);
  }

  function getOrCreateEntry(str: string, key: SdfFontKey): SdfFontEntry {
    let wrapper = cache.get(str);
    if (!wrapper) {
      // Eviction check applies whenever we add a NEW key, regardless of
      // whether the trigger was set() or setPaths().
      if (cache.size >= max) {
        const oldestStr = cache.keys().next().value as string | undefined;
        if (oldestStr !== undefined) {
          const oldest = cache.get(oldestStr)!;
          cache.delete(oldestStr);
          // External cleanup first — caller drops PixiJS Cache + MSDF
          // registry references so future BitmapText lookups can't sample
          // the about-to-be-destroyed atlas.
          if (onEvict) {
            try {
              onEvict(oldest.key);
            } catch (e) {
              console.warn('[sdfBitmapFontStore] onEvict callback threw', e);
            }
          }
          // Deferred destroy — even on LRU eviction, sprites may still be
          // mid-frame referencing the evicted font's textures.
          if (oldest.entry.font) deferDestroy(oldest.entry.font);
        }
      }
      wrapper = { entry: { font: null, paths: null, upem: null, atlasState: null }, key };
      cache.set(str, wrapper);
    }
    return wrapper.entry;
  }

  function promote(str: string): SdfFontEntry | undefined {
    const wrapper = cache.get(str);
    if (!wrapper) return undefined;
    // delete + re-set = move to end (MRU).
    cache.delete(str);
    cache.set(str, wrapper);
    return wrapper.entry;
  }

  return {
    get(key) {
      return promote(keyToStr(key))?.font ?? null;
    },
    set(key, font, upem, atlasState) {
      const str = keyToStr(key);
      const entry = getOrCreateEntry(str, key);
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
      // Only overwrite atlasState when the caller passed one. A `set()` from
      // the upem-touch-up path (sdfFontBuilder commits upem after setPaths)
      // omits atlasState so it doesn't accidentally null it out.
      if (atlasState !== undefined) entry.atlasState = atlasState;
      promote(str);
    },
    getPaths(key) {
      return promote(keyToStr(key))?.paths ?? null;
    },
    getUpem(key) {
      return promote(keyToStr(key))?.upem ?? null;
    },
    getAtlasState(key) {
      return promote(keyToStr(key))?.atlasState ?? null;
    },
    findAtlasStateByFamily(family, weight, italic) {
      for (const wrapper of cache.values()) {
        if (
          wrapper.key.family === family &&
          wrapper.key.weight === weight &&
          wrapper.key.italic === italic &&
          wrapper.entry.atlasState
        ) {
          return wrapper.entry.atlasState;
        }
      }
      return null;
    },
    setPaths(key, codepointToPath, upem) {
      const str = keyToStr(key);
      const entry = getOrCreateEntry(str, key);
      entry.paths = new Map(codepointToPath);
      if (upem !== undefined) entry.upem = upem;
      promote(str);
    },
    scheduleDeferredDestroy(font) {
      deferDestroy(font);
    },
    destroy() {
      // Cancel pending deferred-destroys FIRST — without this, timers
      // outlive the store and fire against destroyed GPU pages.
      for (const handle of pendingDestroyTimers) clearTimeout(handle);
      pendingDestroyTimers.clear();
      // Synchronous destroy — workspace close is the one path where we
      // KNOW no live sprite still references these fonts (the engine + all
      // TextShape instances have been torn down by the time the store's
      // destroy() runs).
      for (const wrapper of cache.values()) {
        wrapper.entry.font?.destroy();
      }
      cache.clear();
    },
  };
}
