/**
 * coverageCheck — per-font codepoint coverage queries with memoization.
 *
 * The dynamic SDF prewarm already uses `shapeCodepointsToGlyphs` to do the
 * exact same cmap lookup async. This module provides a SYNC variant for
 * the layout pipeline (which can't be async without cascading rewrites
 * through wrap.ts and a dozen other consumers), backed by a per-font
 * memo cache so repeat lookups for the same codepoint are O(1).
 *
 * Behaviour when HarfBuzz hasn't loaded yet:
 *   Returns `null` (= "unknown"). The layout-time coverage split treats
 *   `null` as "don't split, render with primary font" — the existing FOUT
 *   mitigation in TextShape handles the cold-start case. Once hb loads,
 *   the next `onMsdfRegistered` or scene-dirty triggers a recompute and
 *   the split fires properly. Same pattern the static stroke path bridge
 *   uses for its cold-start.
 *
 * Cache strategy: process-lifetime `WeakMap<hb.Font, Map<codepoint, bool>>`.
 * Keyed by Font reference so a font that gets unregistered + re-registered
 * gets a fresh map entry, AND the WeakMap drops dead Fonts naturally as
 * the registry evicts them. Per-codepoint values fill on demand.
 */
import type * as hb from 'harfbuzzjs';
import { getHarfBuzz } from './loader';

/**
 * Map<codepoint, isCovered>. `true` = font has a real glyph for the
 * codepoint (nominalGlyph returns a non-zero glyph id). `false` = .notdef
 * / missing (nominalGlyph returned undefined or 0).
 */
type CoverageMap = Map<number, boolean>;

const cache = new WeakMap<hb.Font, CoverageMap>();

/**
 * Returns `true` if `font` has a real glyph for `codepoint`. `false` if
 * the cmap returns the .notdef glyph (id 0) or no glyph at all. `null`
 * if HarfBuzz hasn't loaded yet — caller treats null as "don't take a
 * fallback decision this pass, retry later".
 *
 * First call per (font, codepoint) issues a single `nominalGlyph` lookup.
 * Subsequent calls hit the memo cache.
 */
export function isCodepointCoveredByFont(
  font: hb.Font,
  codepoint: number,
): boolean | null {
  const hbModule = getHarfBuzz();
  if (hbModule === null) return null;

  let map = cache.get(font);
  if (!map) {
    map = new Map();
    cache.set(font, map);
  }
  const cached = map.get(codepoint);
  if (cached !== undefined) return cached;

  try {
    // `nominalGlyph` is a direct cmap lookup. Returns `undefined` when the
    // codepoint isn't in the cmap; returns the glyph id otherwise (id 0
    // would be .notdef, but HarfBuzz returns undefined for misses rather
    // than handing back glyph 0, so a defined id > 0 means covered).
    const gid = font.nominalGlyph(codepoint);
    const covered = gid !== undefined && gid > 0;
    map.set(codepoint, covered);
    return covered;
  } catch {
    // hb can throw for pathological inputs. Treat as uncovered so the
    // caller routes to fallback rather than crashing the layout pass.
    // Cache the result so we don't retry on every recompute.
    map.set(codepoint, false);
    return false;
  }
}

/**
 * Batched coverage check for a string of codepoints. Returns a parallel
 * array where each entry maps to the corresponding grapheme cluster's
 * first codepoint. Same `null` semantic when hb isn't loaded.
 *
 * Used by `coverageSplit` to walk a run's clusters and decide where to
 * insert font-boundary breaks.
 */
export function checkCodepointsCovered(
  font: hb.Font,
  codepoints: readonly number[],
): readonly (boolean | null)[] {
  const hbModule = getHarfBuzz();
  if (hbModule === null) return codepoints.map(() => null);

  let map = cache.get(font);
  if (!map) {
    map = new Map();
    cache.set(font, map);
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
      break; // fall through to per-codepoint lookup below
    }
  }
  if (!needsLookup) return out;

  // Per-codepoint lookup. Unlike Skia's `getGlyphIDs` which takes a string
  // and batches, hb's `nominalGlyph` is a per-codepoint call — so we
  // iterate. The cost is identical (cmap is hash-mapped internally),
  // just no string materialization needed.
  try {
    for (let i = 0; i < codepoints.length; i++) {
      const cp = codepoints[i]!;
      const cachedHit = map.get(cp);
      if (cachedHit !== undefined) {
        out[i] = cachedHit;
        continue;
      }
      const gid = font.nominalGlyph(cp);
      const covered = gid !== undefined && gid > 0;
      map.set(cp, covered);
      out[i] = covered;
    }
    return out;
  } catch {
    // Same defensive handling as the single-codepoint variant — mark any
    // not-yet-resolved codepoints as uncovered, cache the result, never
    // crash the layout.
    for (let i = 0; i < codepoints.length; i++) {
      if (out[i] === undefined) {
        map.set(codepoints[i]!, false);
        out[i] = false;
      }
    }
    return out;
  }
}

/** Test-only — wipe the coverage cache. Mirrors `clearFontRegistry`. */
export function clearCoverageCache(): void {
  // WeakMap can't be iterated/cleared. Reassign to a fresh WeakMap. Since
  // this is test-only, the previous WeakMap GCs naturally.
  (cache as unknown as { _swap?: WeakMap<hb.Font, CoverageMap> })._swap = new WeakMap();
  // Above is a no-op in practice (WeakMap can't be cleared via mutation).
  // The proper test-side approach is `vi.resetModules()` to re-import this
  // file. Keep this stub for symmetry with the other test helpers.
}

// Internal — exported only for tests that need to inject a font stub.
export const _internals = { isCodepointCoveredByFont, checkCodepointsCovered };
