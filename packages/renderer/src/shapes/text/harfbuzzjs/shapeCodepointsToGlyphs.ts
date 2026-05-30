/**
 * shapeCodepointsToGlyphs — given a registered font and a set of Unicode
 * codepoints, return the set of glyph IDs hb's cmap assigns to those
 * codepoints. Used by the dynamic-SDF prewarm path: scan the doc for
 * codepoints, ask hb which glyph IDs the new font uses for them, and
 * hand that exact subset to the SDF worker.
 *
 * We use `hb.Font.nominalGlyph(unicode)` per codepoint — a direct cmap
 * lookup. No shaping is needed for this pre-bake step: line breaking,
 * BiDi, and ligatures don't matter when the question is just "which
 * glyph ID covers this codepoint?".
 *
 * Surrogate pairs: we iterate per codepoint, so an astral codepoint like
 * U+1F600 is asked about once with its full 0x1F600 value (not as two
 * UTF-16 halves). No need for a separate `numCodePoints` arg here.
 */
import type { RegisteredFont } from './fontRegistry';
import { loadHarfBuzz } from './loader';
import { glyphIdCovers } from './coverageCheck';

/**
 * Look up the glyph IDs the font assigns to `codepoints`. Returns a
 * `Map<codepoint, glyphId>` so callers preserve both the cmap-mapped glyph
 * (for SDF generation) AND the originating codepoint (for keying the
 * resulting BitmapFont's `chars` dict — PixiJS BitmapText shapes by
 * codepoint, not glyph id, so the chars lookup MUST be keyed by codepoint).
 *
 * Cmap-miss codepoints (`nominalGlyph` returns `undefined`) AND codepoints
 * that resolve to `gid === 0` (`.notdef`) are filtered out — mirrors
 * `extractAllCodepointsFromFace`, which walks `face.collectUnicodes()` and
 * therefore only ever yields codepoints with valid glyph mappings. Without
 * this filter, the downstream SDF prewarm would route uncovered codepoints
 * into the bake pipeline only to draw blank `.notdef` boxes.
 *
 * Duplicate codepoints in the input collapse (Map semantics) — the iteration
 * order of the result mirrors first-seen order of distinct codepoints.
 */
export async function shapeCodepointsToGlyphs(
  registeredFont: RegisteredFont,
  codepoints: Iterable<number>,
): Promise<Map<number, number>> {
  // Materialize the distinct codepoints in first-seen order.
  const seen = new Set<number>();
  const cps: number[] = [];
  for (const cp of codepoints) {
    if (seen.has(cp)) continue;
    seen.add(cp);
    cps.push(cp);
  }
  if (cps.length === 0) return new Map();

  await loadHarfBuzz();
  const font = registeredFont.font;

  const out = new Map<number, number>();
  for (const cp of cps) {
    const gid = font.nominalGlyph(cp);
    // Skip cmap misses and .notdef resolutions — symmetric with
    // extractAllCodepointsFromFace, which only yields codepoints with
    // valid cmap entries.
    if (!glyphIdCovers(gid)) continue;
    out.set(cp, gid);
  }
  return out;
}
