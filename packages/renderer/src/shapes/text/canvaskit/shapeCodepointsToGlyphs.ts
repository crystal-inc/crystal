/**
 * shapeCodepointsToGlyphs — given a registered typeface and a set of
 * Unicode codepoints, return the set of glyph IDs Skia's cmap assigns to
 * those codepoints. Used by the dynamic-SDF prewarm path: scan the doc for
 * codepoints, ask Skia which glyph IDs the new typeface uses for them, and
 * hand that exact subset to the SDF worker.
 *
 * We bypass `ParagraphBuilder` deliberately — paragraph shaping is a full
 * shaper run (line breaking, BiDi, ligatures, kerning) and we don't need
 * any of that to answer the simpler question "which glyph IDs cover this
 * codepoint set?". `Font.getGlyphIDs` is a direct cmap lookup, far cheaper,
 * and what mature design tools use for this exact pre-bake step.
 *
 * `numCodePoints` IS passed explicitly so a surrogate-pair string like
 * `'\u{1F600}'` (UTF-16 length 2, codepoint length 1) hits the cmap as one
 * codepoint, not two halves that would each return `.notdef`. CanvasKit's
 * signature is `getGlyphIDs(str, numCodePoints?, output?)`.
 */
import type { Font, Typeface } from 'canvaskit-wasm';
import type { RegisteredFont } from './fontRegistry';
import { loadCanvasKit } from './loader';

export interface ShapeCodepointsOptions {
  /**
   * Variable-font axes (e.g. `wght`, `ital`, `slnt`). Routed via
   * `Font.setVariations` when CanvasKit exposes it (typed at runtime — the
   * canvaskit-wasm 0.41 d.ts doesn't include `setVariations`, but the
   * embind surface does). The typeface may already be a variation
   * instance, in which case axes are a no-op.
   */
  axes?: Readonly<Record<string, number>>;
}

/**
 * Look up the glyph IDs the typeface assigns to `codepoints`. Returns a
 * `Map<codepoint, glyphId>` so callers preserve both the cmap-mapped glyph
 * (for SDF generation) AND the originating codepoint (for keying the
 * resulting BitmapFont's `chars` dict — PixiJS BitmapText shapes by
 * codepoint, not glyph id, so the chars lookup MUST be keyed by codepoint).
 *
 * Glyph id 0 (`.notdef`) is INCLUDED if Skia returns it for any codepoint —
 * the worker still bakes the .notdef outline for accurate tofu rendering.
 *
 * Duplicate codepoints in the input collapse (Map semantics) — the iteration
 * order of the result mirrors first-seen order of distinct codepoints.
 */
export async function shapeCodepointsToGlyphs(
  registeredFont: RegisteredFont,
  codepoints: Iterable<number>,
  options: ShapeCodepointsOptions = {},
): Promise<Map<number, number>> {
  // Materialize the distinct codepoints in first-seen order. A Set used as
  // the iterable would also work, but we need an indexed array to align
  // with the Uint16Array result of `getGlyphIDs`.
  const seen = new Set<number>();
  const cps: number[] = [];
  for (const cp of codepoints) {
    if (seen.has(cp)) continue;
    seen.add(cp);
    cps.push(cp);
  }
  if (cps.length === 0) return new Map();

  const ck = await loadCanvasKit();
  // Size is irrelevant for cmap lookup — pick a small but positive value
  // so embind doesn't complain. The rasterizer constructs its own Font at
  // the actual rendering size; this Font is throwaway.
  const font = new ck.Font(registeredFont.typeface as Typeface, 16);
  try {
    applyAxesIfSupported(font, options.axes);
    const str = String.fromCodePoint(...cps);
    const ids = font.getGlyphIDs(str, cps.length);
    const out = new Map<number, number>();
    // `ids` is a Uint16Array aligned 1:1 with `cps` (we explicitly passed
    // numCodePoints=cps.length so surrogate pairs collapse correctly).
    for (let i = 0; i < cps.length; i++) out.set(cps[i]!, ids[i]!);
    return out;
  } finally {
    // Release the embind handle so it doesn't leak. The interop layer
    // doesn't always expose `.delete`; guard the call to keep host-only
    // stub fonts (test path) safe.
    (font as unknown as { delete?: () => void }).delete?.();
  }
}

function applyAxesIfSupported(
  font: Font,
  axes: Readonly<Record<string, number>> | undefined,
): void {
  if (!axes) return;
  const entries = Object.entries(axes);
  if (entries.length === 0) return;
  // `setVariations` isn't declared in canvaskit-wasm's .d.ts but exists in
  // the embind surface at runtime — same pattern the rasterizer uses
  // (see `atlas/rasterizer.ts`). When absent (older CanvasKit builds), we
  // just skip — the cmap lookup is identical regardless of axes, so the
  // returned glyph IDs are still correct; only the `.notdef` outline for
  // axis-specific glyphs (rare) would differ.
  const setVariations = (font as unknown as {
    setVariations?: (vars: { axis: string; value: number }[]) => void;
  }).setVariations;
  if (typeof setVariations !== 'function') return;
  const variations = entries.map(([axis, value]) => ({ axis, value }));
  setVariations.call(font, variations);
}
