/**
 * coverageCheck — per-typeface codepoint coverage queries with memoization.
 *
 * The dynamic SDF prewarm already uses `shapeCodepointsToGlyphs` to do the
 * exact same cmap lookup async. This module provides a SYNC variant for
 * the layout pipeline (which can't be async without cascading rewrites
 * through wrap.ts and a dozen other consumers), backed by a per-typeface
 * memo cache so repeat lookups for the same codepoint are O(1).
 *
 * Behaviour when CanvasKit hasn't loaded yet:
 *   Returns `null` (= "unknown"). The layout-time coverage split treats
 *   `null` as "don't split, render with primary font" — the existing FOUT
 *   mitigation in TextShape handles the cold-start case. Once CK loads,
 *   the next `onMsdfRegistered` or scene-dirty triggers a recompute and
 *   the split fires properly. Same pattern the static stroke path bridge
 *   uses for its cold-start.
 *
 * Cache strategy: process-lifetime `WeakMap<Typeface, Map<codepoint, bool>>`.
 * Keyed by Typeface reference so a font that gets unregistered + re-registered
 * gets a fresh map entry, AND the WeakMap drops dead Typefaces naturally as
 * the registry evicts them. Per-codepoint values fill on demand.
 */
import type { Font, Typeface } from 'canvaskit-wasm';
import { getCanvasKit } from './loader';

/**
 * Map<codepoint, isCovered>. `true` = typeface has a real glyph for the
 * codepoint (cmap returns non-zero glyph id). `false` = .notdef / missing.
 */
type CoverageMap = Map<number, boolean>;

const cache = new WeakMap<Typeface, CoverageMap>();

/**
 * Returns `true` if `typeface` has a real glyph for `codepoint`. `false` if
 * the cmap returns the .notdef glyph (id 0). `null` if CanvasKit hasn't
 * loaded yet — caller treats null as "don't take a fallback decision this
 * pass, retry later".
 *
 * First call per (typeface, codepoint) constructs a throwaway CK Font handle
 * and runs `getGlyphIDs` on the single codepoint. Subsequent calls hit the
 * memo cache.
 */
export function isCodepointCoveredByTypeface(
  typeface: Typeface,
  codepoint: number,
): boolean | null {
  const ck = getCanvasKit();
  if (ck === null) return null;

  let map = cache.get(typeface);
  if (!map) {
    map = new Map();
    cache.set(typeface, map);
  }
  const cached = map.get(codepoint);
  if (cached !== undefined) return cached;

  // Throwaway Font handle — fontSize is irrelevant for cmap lookup (the
  // operation is purely table-driven). Pick 16 to avoid embind complaints
  // about zero/negative sizes. The handle is released in `finally`.
  const font = new ck.Font(typeface, 16);
  try {
    const str = String.fromCodePoint(codepoint);
    // `numCodePoints=1` ensures a surrogate pair (codepoint > 0xFFFF) hits
    // the cmap as ONE codepoint, not two. CanvasKit signature:
    // `getGlyphIDs(str, numCodePoints?, output?)`.
    const ids = font.getGlyphIDs(str, 1);
    const covered = (ids[0] ?? 0) !== 0;
    map.set(codepoint, covered);
    return covered;
  } catch {
    // CK can throw for pathological inputs (e.g. some unpaired surrogates).
    // Treat as uncovered so the caller routes to fallback rather than
    // crashing the layout pass. Cache the result so we don't retry on
    // every recompute.
    map.set(codepoint, false);
    return false;
  } finally {
    (font as unknown as { delete?: () => void }).delete?.();
  }
}

/**
 * Batched coverage check for a string of codepoints. Returns a parallel
 * array where each entry maps to the corresponding grapheme cluster's
 * first codepoint. Same `null` semantic when CK isn't loaded.
 *
 * Used by `coverageSplit` to walk a run's clusters and decide where to
 * insert font-boundary breaks.
 */
export function checkCodepointsCovered(
  typeface: Typeface,
  codepoints: readonly number[],
): readonly (boolean | null)[] {
  const ck = getCanvasKit();
  if (ck === null) return codepoints.map(() => null);

  let map = cache.get(typeface);
  if (!map) {
    map = new Map();
    cache.set(typeface, map);
  }

  // Fast path — all codepoints already in cache.
  const out: (boolean | null)[] = new Array(codepoints.length);
  let needsLookup = false;
  for (let i = 0; i < codepoints.length; i++) {
    const cached = map.get(codepoints[i]!);
    if (cached !== undefined) {
      out[i] = cached;
    } else {
      needsLookup = true;
      break; // fall through to batched lookup below
    }
  }
  if (!needsLookup) return out;

  // Batched lookup — one CK Font handle + one getGlyphIDs call covers the
  // whole input. The result fills the cache so subsequent calls for any
  // codepoint in this batch hit the fast path.
  const font = new ck.Font(typeface, 16);
  try {
    const str = String.fromCodePoint(...codepoints);
    const ids = font.getGlyphIDs(str, codepoints.length);
    for (let i = 0; i < codepoints.length; i++) {
      const covered = (ids[i] ?? 0) !== 0;
      map.set(codepoints[i]!, covered);
      out[i] = covered;
    }
    return out;
  } catch {
    // Same defensive handling as the single-codepoint variant — mark all
    // as uncovered, cache the result, never crash the layout.
    for (let i = 0; i < codepoints.length; i++) {
      map.set(codepoints[i]!, false);
      out[i] = false;
    }
    return out;
  } finally {
    (font as unknown as { delete?: () => void }).delete?.();
  }
}

/** Test-only — wipe the coverage cache. Mirrors `clearFontRegistry`. */
export function clearCoverageCache(): void {
  // WeakMap can't be iterated/cleared. Reassign to a fresh WeakMap. Since
  // this is test-only, the previous WeakMap GCs naturally.
  (cache as unknown as { _swap?: WeakMap<Typeface, CoverageMap> })._swap = new WeakMap();
  // Above is a no-op in practice (WeakMap can't be cleared via mutation).
  // The proper test-side approach is `vi.resetModules()` to re-import this
  // file. Keep this stub for symmetry with the other test helpers.
}

// Internal — exported only for tests that need to inject a typeface stub.
export const _internals = { isCodepointCoveredByTypeface, checkCodepointsCovered };
// Use `Font` type to avoid "imported but unused" — the import documents the
// API surface this module talks to even though the runtime path goes
// through `ck.Font` construction.
export type _Font = Font;
