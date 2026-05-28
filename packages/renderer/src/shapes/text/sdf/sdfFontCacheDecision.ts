/**
 * Pure decision for the SDF worker's 1-entry font cache.
 *
 * The worker caches ONE loaded font (msdfgen holds a single font
 * module-globally). On each `generate` it must decide, given the currently
 * cached font's key + the codepoints already loaded into msdfgen's charset,
 * what to do with the incoming request:
 *
 *   - `'load'`  — key miss (or first bake): re-parse the TTF into both
 *                 libraries and replace the cache. `nextLoadedCps` is the
 *                 incoming request's codepoints.
 *   - `'widen'` — key hit, but the request introduces codepoints not yet in
 *                 the charset: reuse the cached handles, widen msdfgen's
 *                 charset to `nextLoadedCps` (the union).
 *   - `'reuse'` — key hit, every requested codepoint already loaded: reuse
 *                 the cached handles untouched. `nextLoadedCps` is the
 *                 unchanged loaded set.
 *
 * Kept pure (no WASM, no module state) so it is unit-testable in node — the
 * worker itself can't be exercised in isolation because it imports harfbuzzjs
 * + msdfgen at module top.
 */

export type SdfFontCacheAction = 'load' | 'widen' | 'reuse';

export interface SdfFontCacheState {
  fontKey: string;
  /** Codepoints currently loaded into msdfgen's charset. */
  loadedCps: ReadonlySet<number>;
}

export interface SdfFontCacheDecision {
  action: SdfFontCacheAction;
  /**
   * The codepoint set that should be loaded after applying this decision.
   * For `'load'` it's the request's codepoints; for `'widen'` the union of
   * the cached set + the request's; for `'reuse'` the unchanged cached set.
   */
  nextLoadedCps: Set<number>;
}

export function decideFontCache(
  cached: SdfFontCacheState | null,
  reqFontKey: string,
  reqCodepoints: readonly number[],
): SdfFontCacheDecision {
  if (cached === null || cached.fontKey !== reqFontKey) {
    // Different font (or first bake) — full reload.
    return { action: 'load', nextLoadedCps: new Set(reqCodepoints) };
  }
  // Same font — widen only if the request brings codepoints not yet loaded.
  const next = new Set(cached.loadedCps);
  let hasNew = false;
  for (const cp of reqCodepoints) {
    if (!next.has(cp)) {
      next.add(cp);
      hasNew = true;
    }
  }
  if (hasNew) return { action: 'widen', nextLoadedCps: next };
  return { action: 'reuse', nextLoadedCps: next };
}
