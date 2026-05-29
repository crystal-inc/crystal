import type * as hb from 'harfbuzzjs';

/**
 * Maximum codepoints we'll eager-bake. Above this, fall back to the
 * scan-doc-extractor + lazy bake path. The name reflects intent: "max
 * codepoints to eager-bake", not "what counts as CJK" — CJK exclusion
 * is today's primary use case but the mechanism is fully general.
 *
 * Calibrated by Phase 0 Spike 1: Inter Variable cmap measured at 2857
 * codepoints, giving ~2x headroom for future Inter expansions or
 * non-CJK multi-script fonts. Noto Sans JP / SC / KR sit at 17k-50k
 * codepoints and cleanly fall back.
 */
export const EAGER_CODEPOINT_LIMIT = 5000;

export interface EagerExtractResult {
  mode: 'eager' | 'fallback';
  codepoints?: ReadonlySet<number>;
}

/**
 * Read the full cmap codepoint set from a harfbuzzjs Face. Returns
 * `mode: 'eager'` with the codepoints (as a `ReadonlySet<number>`) when
 * the cmap fits under `EAGER_CODEPOINT_LIMIT`; returns `mode: 'fallback'`
 * (no codepoints) when the cmap is too large for eager baking.
 *
 * Callers route the `'fallback'` path to the existing scan-doc-extractor
 * + lazy bake pipeline (used today for any newly-typed codepoint).
 *
 * The harfbuzzjs `Face.collectUnicodes()` returns a `Uint32Array` (per
 * `harfbuzzjs@1.2.0/dist/index.d.mts:128`), not a `Set`. We convert to
 * a `Set` here so downstream consumers get a `has`/`size` API and don't
 * have to know the underlying transport type.
 */
export function extractAllCodepointsFromFace(face: hb.Face): EagerExtractResult {
  const cmap = face.collectUnicodes();
  if (cmap.length > EAGER_CODEPOINT_LIMIT) {
    return { mode: 'fallback' };
  }
  return { mode: 'eager', codepoints: new Set(cmap) };
}
