/**
 * staticStrokePathBridge — closes the stroke-render gap for STATIC MSDF
 * fonts (bundled .fnt assets such as Inter).
 *
 * Background. The dynamic SDF worker emits an SVG path per glyph alongside
 * its atlas tile (`SdfGenResponse.glyphPathsSvg`); the prewarm pipe writes
 * those into the active `SdfBitmapFontStore` via `setPaths`. The stroke
 * renderer (`TextShape.lookupGlyphPaths`) then reads them back to compose a
 * vector-path PIXI.Graphics per stroke layer.
 *
 * Static MSDF fonts never go through the worker — they load directly via
 * `Assets.load(...)` from a pre-baked `.fnt`. The font store has no path
 * data for them, so the stroke renderer's lookup returns null and strokes
 * silently fail. That's the gap this bridge fills: on first stroke request
 * for a static font, lazy-instantiate a main-thread HarfBuzz extractor,
 * walk the requested codepoints, and write the resulting paths into the
 * same `SdfBitmapFontStore` slot the dynamic path uses. After completion
 * the bridge fires `onPathsReady` so subscribers (TextShape) can flip
 * dirty and re-recompute — the next pass reads paths from the store and
 * strokes paint.
 *
 * Performance shape. HarfBuzz init + Face+Font construction is ~5-15ms
 * per font binary; per-glyph `glyphToPath` is sub-millisecond. Static
 * fonts in this app are bundled Inter (Regular / Bold × upright / italic
 * = 4 binaries), and a typical doc references a few hundred codepoints
 * total. First stroke on each tuple costs one async tick; subsequent
 * strokes hit the store cache.
 *
 * Coalescing. Concurrent requests for the same `fontHash` share one
 * in-flight extract; the in-flight one reads `existing` once at start
 * and extracts every missing codepoint it sees. Late-arriving codepoints
 * (e.g. user typed more characters during the bake window) get caught by
 * the NEXT recompute tick after `onPathsReady` fires — `TextShape`
 * inspects the layout codepoints fresh on each pass.
 *
 * Architectural note: lives in `msdf/` alongside `staticPathExtractor`
 * because it's the host-side bridge between that extractor and the SDF
 * font store. The SDF store itself stays in `sdf/` — it doesn't know
 * (or need to know) that paths came from the main thread vs. the worker.
 */
import type { RegisteredFont } from '../harfbuzzjs/fontRegistry';
import type { SdfBitmapFontStore, SdfFontKey } from '../sdf/sdfBitmapFontStore';
import { createStaticPathExtractor, type StaticPathExtractor } from './staticPathExtractor';

export interface StaticStrokePathBridge {
  /**
   * Ensure the active font store has SVG paths for every codepoint in
   * `codepoints` keyed under the given STATIC-MSDF font. Cheap when paths
   * are already cached; kicks off an async HB extract when codepoints
   * are missing. Returns immediately — completion is signalled via
   * `onPathsReady`.
   *
   * No-op when `codepoints` is empty, all codepoints are already in the
   * store, or an in-flight extract for the same `fontHash` is running.
   */
  requestPaths(font: RegisteredFont, codepoints: Iterable<number>): void;
  /**
   * Subscribe to "a batch of static paths just landed in the store".
   * Returns an unsubscribe function.
   */
  onPathsReady(listener: (font: RegisteredFont) => void): () => void;
  /** Test-only — drop listeners + cancel in-flight tracking. */
  destroy(): void;
}

// Module-level singleton handle, mirroring `activeFontStore`. Wired by the
// host's prewarm bootstrap alongside the SDF font store so both sides of
// the static-font stroke pipeline coexist in one place. Null until init —
// `TextShape.lookupGlyphPaths` checks for null and silently skips the
// extract trigger (legacy "no stroke this frame" behavior).
let active: StaticStrokePathBridge | null = null;

export function setStaticStrokePathBridge(bridge: StaticStrokePathBridge | null): void {
  active = bridge;
}

export function getStaticStrokePathBridge(): StaticStrokePathBridge | null {
  return active;
}

export interface CreateStaticStrokePathBridgeOpts {
  /** Where extracted paths get written. Shared with the dynamic SDF path. */
  store: SdfBitmapFontStore;
  /** Optional override — tests inject deterministic extractors here. */
  extractor?: StaticPathExtractor;
}

function fontStoreKey(font: RegisteredFont): SdfFontKey {
  // Mirror the keying convention `sdfPrewarm` uses when it writes dynamic
  // paths — same store, same key shape so the same `getPaths` call resolves
  // both static and dynamic entries through one read path.
  return {
    family: font.family,
    fontHash: font.hash,
    weight: font.weight,
    italic: font.italic,
    axesKey: '',
  };
}

export function createStaticStrokePathBridge(
  opts: CreateStaticStrokePathBridgeOpts,
): StaticStrokePathBridge {
  const extractor = opts.extractor ?? createStaticPathExtractor();
  const listeners = new Set<(font: RegisteredFont) => void>();
  // Coalesce by fontHash — a burst of `requestPaths(sameFont, ...)` calls
  // during a single recompute pass shares one extract. The in-flight value
  // is the Promise so destroy() could await it if needed (currently fires
  // and drops on the floor — fine for tests).
  const inFlight = new Map<string, Promise<void>>();

  return {
    requestPaths(font, codepoints) {
      const cps = [...codepoints];
      if (cps.length === 0) return;

      const storeKey = fontStoreKey(font);
      const existing = opts.store.getPaths(storeKey);

      // Skip codepoints already in the store. A subsequent request with
      // strictly the same set is a no-op; a request with NEW codepoints
      // refills the missing ones in the next bake.
      const missing = existing
        ? cps.filter((cp) => !existing.has(cp))
        : cps;
      if (missing.length === 0) return;

      const flightKey = font.hash;
      if (inFlight.has(flightKey)) return;

      const work = (async () => {
        try {
          // Extract each missing codepoint's path serially — the underlying
          // HB Font handle is shared, so parallel awaits don't help. We
          // accumulate in a LOCAL map first; the union with the store's
          // current state happens at the END (just before setPaths) so any
          // writes that landed in the slot DURING our await window are not
          // overwritten. The dynamic SDF worker writes to the same slot
          // for dynamic fonts and we want to be tolerant of that even
          // though static and dynamic fonts can't share a `fontHash` in
          // practice today.
          const fresh = new Map<number, string>();
          for (const cp of missing) {
            const path = await extractor.getPath(font.buffer, cp);
            // null = .notdef / whitespace / extract failure — skip so the
            // stroke renderer's "no path" branch fires for that codepoint
            // (matches the dynamic worker behavior, which emits an empty
            // string for the same cases and the builder filters them out).
            if (path !== null) fresh.set(cp, path);
          }
          // Read upem from the same font binary — cached on the extractor
          // after the first getPath call, so this is a no-op lookup.
          // `null` means HB init failed; the store's null upem causes the
          // stroke renderer to fall back to its hardcoded default. Skip the
          // commit in that case so we don't overwrite a previously-cached
          // upem with null.
          const upem = await extractor.getUpem(font.buffer);
          // Re-read the store IMMEDIATELY before committing. `setPaths`
          // REPLACES the entry's map, and during our extraction window an
          // interleaved writer (e.g. a hypothetical dynamic re-bake against
          // the same fontHash, or a sibling bridge call that finished while
          // we were awaiting) may have added codepoints we'd otherwise
          // clobber. Union: latest-store-state + everything we extracted.
          // Our `fresh` entries win on conflict because they're THIS call's
          // intentional output for the codepoints the caller asked about.
          const latest = opts.store.getPaths(storeKey);
          const merged = new Map<number, string>(latest ?? []);
          for (const [cp, path] of fresh) merged.set(cp, path);
          opts.store.setPaths(storeKey, merged, upem ?? undefined);
          for (const listener of listeners) {
            try {
              listener(font);
            } catch (e) {
              // A throwing subscriber must not break sibling subscribers.
              console.warn('[staticStrokePathBridge] onPathsReady listener threw', e);
            }
          }
        } finally {
          inFlight.delete(flightKey);
        }
      })();
      inFlight.set(flightKey, work);
    },
    onPathsReady(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    destroy() {
      listeners.clear();
      inFlight.clear();
    },
  };
}
