/**
 * Lazy main-thread HarfBuzz loader + per-font glyph-path cache for static
 * MSDF assets (Inter and any other bundled .fnt fonts). Dynamic fonts get
 * their paths emitted by the SDF worker; static fonts ship without path
 * data, so we lazy-init a main-thread HarfBuzz instance on first stroke
 * request and extract paths on demand.
 *
 * Dynamic-import semantics: `import('harfbuzzjs')` lives behind the
 * factory's first `getPath` call. Vite/Rollup code-split this into a
 * separate chunk; users who never put a stroke on static-MSDF text never
 * pay the ~50KB gzipped bundle cost.
 *
 * Failure mode: HB WASM init can fail (CSP issues, transient network on
 * the chunk fetch, browser denies SharedArrayBuffer, etc.). `getPath`
 * returns `null` on any HB-side failure so the stroke renderer falls back
 * to "no stroke this frame" instead of crashing the app. The failure is
 * logged once, then subsequent calls return null immediately (no retry
 * storm).
 *
 * Caching:
 *   - HB module: one dynamic import per process (singleton, lives forever).
 *   - HB Font handles: one per ArrayBuffer identity (WeakMap so GC reclaims
 *     them when the source buffer is dropped).
 *   - Path strings: keyed by `(fontBuffer, codepoint)`; cached forever once
 *     known. Negative lookups (.notdef, whitespace, glyphToPath throws) are
 *     cached as `null` so repeated misses are cheap.
 *
 * harfbuzzjs 1.x API used (matches `sdfWorker.ts`):
 *   - `new hb.Blob(arrayBuffer)`
 *   - `new hb.Face(blob, 0)`
 *   - `new hb.Font(face)`
 *   - `font.nominalGlyph(codepoint) → number | undefined`
 *   - `font.glyphToPath(glyphId) → string`
 *
 * v1.x cleanup goes through `FinalizationRegistry` inside the HB classes —
 * `.destroy()` is not part of the public surface, so we let GC handle it.
 */

type HBModule = typeof import('harfbuzzjs');
type HBFont = InstanceType<HBModule['Font']>;

export interface StaticPathExtractor {
  /**
   * Resolve the SVG path string for a codepoint in the given font binary.
   * First call per font buffer initializes HB + a `Face`/`Font` pair.
   * Subsequent calls hit a per-(buffer, codepoint) memo cache.
   *
   * Returns `null` when HB init fails or when the codepoint has no outline
   * (whitespace, .notdef). Stroke renderer treats null as "skip this
   * glyph's stroke band" — text fill still renders normally.
   */
  getPath(fontBuffer: ArrayBuffer, codepoint: number): Promise<string | null>;
  /**
   * Read the font's units-per-em from the bundled binary. Returns `null`
   * when HB init fails (matches the failure shape of `getPath`). Cached
   * via the same per-buffer FontEntry, so first-call cost is shared with
   * `getPath`.
   */
  getUpem(fontBuffer: ArrayBuffer): Promise<number | null>;
  /**
   * Reset internal state. Mostly useful for tests that need to re-exercise
   * the lazy-init path; production callers create one extractor per app and
   * keep it alive.
   */
  destroy(): void;
}

interface FontEntry {
  font: HBFont;
  paths: Map<number, string | null>;
  /** Captured from `hb.Face.upem` at init time — used to drive stroke scale. */
  upem: number;
}

export function createStaticPathExtractor(): StaticPathExtractor {
  let hbPromise: Promise<HBModule> | null = null;
  // Sticky: once init fails, every subsequent call short-circuits to null.
  // Prevents the dev console from flooding with the same WASM-load error
  // every time the stroke pass runs (60fps would mean 60 warnings/sec).
  let hbFailed = false;
  // WeakMap keys → GC reclaims the FontEntry when the source buffer drops.
  const fontEntries = new WeakMap<ArrayBuffer, Promise<FontEntry | null>>();

  async function getFontEntry(fontBuffer: ArrayBuffer): Promise<FontEntry | null> {
    if (hbFailed) return null;
    const cached = fontEntries.get(fontBuffer);
    if (cached) return cached;
    const work = (async (): Promise<FontEntry | null> => {
      try {
        // Dynamic import keeps harfbuzzjs (~50KB gz) out of the initial
        // main-thread bundle. Vite/Rollup code-split this into a chunk
        // loaded on first stroke request only.
        if (!hbPromise) hbPromise = import('harfbuzzjs');
        const hb = await hbPromise;
        const blob = new hb.Blob(fontBuffer);
        const face = new hb.Face(blob, 0);
        const font = new hb.Font(face);
        return { font, paths: new Map<number, string | null>(), upem: face.upem };
      } catch (err) {
        // First failure flips the sticky flag so subsequent callers fast-fail.
        if (!hbFailed) {
          hbFailed = true;
          // eslint-disable-next-line no-console
          console.warn(
            '[staticPathExtractor] HarfBuzz main-thread init failed; ' +
              'static-MSDF strokes will not render. Dynamic-font strokes ' +
              'remain unaffected.',
            err,
          );
        }
        return null;
      }
    })();
    fontEntries.set(fontBuffer, work);
    return work;
  }

  return {
    async getPath(fontBuffer, codepoint) {
      const entry = await getFontEntry(fontBuffer);
      if (!entry) return null;
      // Negative cache hits (null) are valid memo values, so use `has` to
      // distinguish "cached as null" from "never queried".
      if (entry.paths.has(codepoint)) {
        return entry.paths.get(codepoint) ?? null;
      }
      try {
        const gid = entry.font.nominalGlyph(codepoint);
        // .notdef / unknown codepoint → no path. Cache the miss.
        if (gid === undefined) {
          entry.paths.set(codepoint, null);
          return null;
        }
        const path = entry.font.glyphToPath(gid);
        // Empty path string → no outline (whitespace, gid 0). Cache as null
        // so the stroke renderer's "skip this glyph" branch fires uniformly.
        const result = path.length > 0 ? path : null;
        entry.paths.set(codepoint, result);
        return result;
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn(
          '[staticPathExtractor] glyphToPath threw for codepoint',
          codepoint,
          err,
        );
        entry.paths.set(codepoint, null);
        return null;
      }
    },
    async getUpem(fontBuffer) {
      const entry = await getFontEntry(fontBuffer);
      return entry?.upem ?? null;
    },
    destroy() {
      hbPromise = null;
      hbFailed = false;
    },
  };
}
