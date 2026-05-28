/**
 * Scan a list of text strings and return the deduped set of glyph IDs that
 * the configured shaper assigns to them. Used by the dynamic SDF integration
 * to know which glyphs to generate SDFs for — NEVER generate a font's full
 * glyph table (CJK fonts can have 20k+ glyphs).
 *
 * Caller responsibility: pass texts already filtered to a single (font, axes)
 * tuple; this function does not group by font. The shaper callback is injected
 * so unit tests don't need a real harfbuzzjs instance.
 */
export type Shaper = (text: string) => Promise<readonly number[]>;

export async function scanUsedGlyphs(
  texts: readonly string[],
  shape: Shaper,
): Promise<Set<number>> {
  const set = new Set<number>();
  for (const text of texts) {
    const ids = await shape(text);
    for (const id of ids) set.add(id);
  }
  return set;
}
