/**
 * Glyph-ID parity audit between Skia (current shaper, used for layout) and
 * HarfBuzzJS (worker shaper, used for SDF path extraction).
 *
 * Both engines read the same OpenType tables, but their OT-feature application
 * (rvrn, locl, ccmp, salt, ss##, etc.) can pick different glyph variants for
 * the same string at the same nominal axes. Promoting a font to the SDF path
 * when its glyph IDs differ would render visibly wrong characters at the
 * position where layout reserved space for a different glyph.
 *
 * Use: shape a representative test string via Skia (get glyphIds), shape via
 * HarfBuzzJS (in worker), call glyphIdsMatch on the two arrays. If false,
 * keep that (font, axes) on the bitmap fallback path indefinitely.
 *
 * The recommended audit string is a Latin pangram + digits, since OT
 * substitutions in Latin fonts most often differ on common letters under
 * stylistic alternates. Future fonts with non-Latin coverage should add their
 * script's analog.
 */
export function glyphIdsMatch(skia: readonly number[], hb: readonly number[]): boolean {
  if (skia.length !== hb.length) return false;
  for (let i = 0; i < skia.length; i++) {
    if (skia[i] !== hb[i]) return false;
  }
  return true;
}

export const AUDIT_STRING = 'The quick brown fox jumps over the lazy dog 0123456789';
