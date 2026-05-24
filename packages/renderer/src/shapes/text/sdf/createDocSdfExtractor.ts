/**
 * createDocSdfExtractor — bundle the per-doc codepoint scan and the
 * per-font cmap lookup into the exact callback shape `initSdfPrewarmHost`
 * consumes.
 *
 * The codepoint scan is performed ONCE per call to this factory (at
 * doc-open time). The returned callback runs only the lightweight cmap
 * lookup on each `onFontRegistered` fire — far cheaper than re-walking
 * the PM JSON for every font that lands.
 *
 * Apps/web wires this in `bootstrapDocumentFonts` (which already walks the
 * scene to warm font binaries via `scanDocFonts`) so the codepoint walk
 * and the family walk share a doc-open moment without coupling the two
 * scanners to each other.
 */
import type { BaseNode } from '@repo/engine/nodes';
import type { RegisteredFont } from '../canvaskit/fontRegistry';
import { shapeCodepointsToGlyphs } from '../canvaskit/shapeCodepointsToGlyphs';
import { fontTupleKey, scanDocCodepoints } from '../fonts/scanDocCodepoints';

interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
}

/**
 * Build the per-font glyph extractor for a single open doc. The returned
 * callback is what `initSdfPrewarmHost` consumes — on each font
 * registration, it looks up the doc's codepoints for that
 * `(family, weight, italic)` tuple, shapes them via Skia using the newly
 * loaded typeface, and returns the unique glyph IDs the SDF worker should
 * bake.
 *
 * Code path:
 *   1. Scan codepoints — eager, runs once when this factory is called.
 *   2. Per font fire — lazy, runs the cheap Skia cmap lookup.
 *
 * Returning an empty set short-circuits the SDF generation pipeline in
 * `createSdfPrewarm.onFontRegistered`, so fonts unused by the open doc
 * cost nothing.
 */
export function createDocSdfExtractor(
  scene: SceneLike,
): (entry: RegisteredFont) => Promise<Set<number>> {
  const codepointMap = scanDocCodepoints(scene);
  return async (entry) => {
    const key = fontTupleKey(entry.family, entry.weight, entry.italic);
    const codepoints = codepointMap.get(key);
    if (!codepoints || codepoints.size === 0) return new Set();
    return shapeCodepointsToGlyphs(entry, codepoints);
  };
}
