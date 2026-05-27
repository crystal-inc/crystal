/**
 * shapeCodepointsToGlyphs — given a registered font and a set of Unicode
 * codepoints, return the set of glyph IDs hb's cmap assigns to those
 * codepoints. Used by the dynamic-SDF prewarm path: scan the doc for
 * codepoints, ask hb which glyph IDs the new font uses for them, and
 * hand that exact subset to the SDF worker.
 *
 * We use `hb.Font.nominalGlyph(unicode)` per codepoint — a direct cmap
 * lookup, the same operation Skia's `Font.getGlyphIDs` performed in the
 * canvaskit equivalent. No shaping is needed for this pre-bake step:
 * line breaking, BiDi, and ligatures don't matter when the question is
 * just "which glyph ID covers this codepoint?".
 *
 * Surrogate pairs: we iterate per codepoint, so an astral codepoint like
 * U+1F600 is asked about once with its full 0x1F600 value (not as two
 * UTF-16 halves). No need for a separate `numCodePoints` arg here.
 */
import type * as hb from 'harfbuzzjs';
import type { RegisteredFont } from './fontRegistry';
import { loadHarfBuzz } from './loader';

export interface ShapeCodepointsOptions {
  /**
   * Variable-font axes (e.g. `wght`, `ital`, `slnt`). Applied via
   * `hb.Font.setVariations` so the registered font handle inherits the
   * axes for this lookup. Note: this mutates the shared `hb.Font` on the
   * RegisteredFont entry — but since `nominalGlyph` is a pure cmap
   * lookup (independent of axes), the only effect of axes here is on
   * downstream `.notdef` outlines, NOT on which glyph id is returned.
   * Kept for API parity with the canvaskit version.
   *
   * If the registered font slot already had `defaultAxes`, those were
   * baked in at registration time — caller is responsible for picking
   * the right slot.
   */
  axes?: Readonly<Record<string, number>>;
}

/**
 * Look up the glyph IDs the font assigns to `codepoints`. Returns a
 * `Map<codepoint, glyphId>` so callers preserve both the cmap-mapped glyph
 * (for SDF generation) AND the originating codepoint (for keying the
 * resulting BitmapFont's `chars` dict — PixiJS BitmapText shapes by
 * codepoint, not glyph id, so the chars lookup MUST be keyed by codepoint).
 *
 * Glyph id 0 (`.notdef`) is INCLUDED if hb returns it for any codepoint —
 * the worker still bakes the .notdef outline for accurate tofu rendering.
 * `nominalGlyph` returns `undefined` for a complete cmap miss; we treat
 * those as glyph id 0 (.notdef) so the Map shape stays uniform.
 *
 * Duplicate codepoints in the input collapse (Map semantics) — the iteration
 * order of the result mirrors first-seen order of distinct codepoints.
 */
export async function shapeCodepointsToGlyphs(
  registeredFont: RegisteredFont,
  codepoints: Iterable<number>,
  options: ShapeCodepointsOptions = {},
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

  const hbModule = await loadHarfBuzz();
  const font = registeredFont.font;
  applyAxesIfSupported(hbModule, font, options.axes);

  const out = new Map<number, number>();
  for (const cp of cps) {
    // Undefined → cmap miss → treat as glyph id 0 (.notdef). hb does not
    // return 0 on its own for misses; the canvaskit equivalent let Skia
    // return 0 directly, but the meaning is the same: no real glyph.
    const gid = font.nominalGlyph(cp);
    out.set(cp, gid ?? 0);
  }
  return out;
}

function applyAxesIfSupported(
  hbModule: typeof hb,
  font: hb.Font,
  axes: Readonly<Record<string, number>> | undefined,
): void {
  if (!axes) return;
  const entries = Object.entries(axes);
  if (entries.length === 0) return;
  // hb.Font.setVariations is part of the declared d.ts API; guard the call
  // so a host-only stub font (test path) without it stays safe.
  const setVariations = (font as unknown as {
    setVariations?: (vars: hb.Variation[]) => void;
  }).setVariations;
  if (typeof setVariations !== 'function') return;
  const VariationCtor = (hbModule as unknown as { Variation?: typeof hb.Variation }).Variation;
  if (typeof VariationCtor !== 'function') return;
  const variations = entries.map(([axis, value]) => new VariationCtor(axis, value));
  setVariations.call(font, variations);
}
