/**
 * createDocSdfExtractor — bundle the per-doc codepoint scan and the
 * per-font cmap lookup into the exact callback shape `initSdfPrewarmHost`
 * consumes.
 *
 * Per-call rescan: the codepoint map is rebuilt on EVERY `onFontRegistered`
 * fire, not snapshotted at factory time. Required because the picker can
 * register a brand-new font (Roboto, Montserrat, …) AFTER doc-open — if
 * we cached the map at factory time, the picker-introduced tuple would be
 * absent and prewarm would return an empty glyph set, leaving the font
 * without SDF coverage for the whole session. A fresh walk is cheap (PM
 * JSON tree, no Yjs read amplification) and runs at most once per font
 * registration, so the cost is bounded by the number of registered fonts.
 */
import type { BaseNode } from '@repo/engine/nodes';
import type { RegisteredFont } from '../canvaskit/fontRegistry';
import { shapeCodepointsToGlyphs } from '../canvaskit/shapeCodepointsToGlyphs';
import { fontTupleKey, scanDocCodepoints } from '../fonts/scanDocCodepoints';
import { hasMsdfFont } from '../msdf/msdfFontRegistry';

interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
}

/**
 * Build the per-font glyph extractor for a single open doc. The returned
 * callback is what `initSdfPrewarmHost` consumes — on each font
 * registration, it walks the doc fresh, finds the codepoints for that
 * `(family, weight, italic)` tuple, shapes them via Skia using the newly
 * loaded typeface, and returns the unique glyph IDs the SDF worker should
 * bake.
 *
 * Returning an empty set short-circuits the SDF generation pipeline in
 * `createSdfPrewarm.onFontRegistered`, so fonts unused by the open doc
 * cost nothing beyond a single scan walk.
 */
export function createDocSdfExtractor(
  scene: SceneLike,
): (entry: RegisteredFont) => Promise<Set<number>> {
  return async (entry) => {
    // Bundled static MSDF (e.g. Inter) takes precedence over dynamic worker
    // bake. Without this guard the worker would re-rasterize the same
    // (family, weight, italic) tuple from the just-loaded TTF, register it
    // under a competing fontFamily, and overwrite the higher-quality static
    // entry in the registry — wasting ~100-500ms of worker time per variant
    // and silently swapping crisp pre-baked atlases for runtime-baked ones.
    if (hasMsdfFont(entry.family, entry.weight, entry.italic)) return new Set();
    const codepointMap = scanDocCodepoints(scene);
    const key = fontTupleKey(entry.family, entry.weight, entry.italic);
    const codepoints = codepointMap.get(key);
    if (!codepoints || codepoints.size === 0) return new Set();
    return shapeCodepointsToGlyphs(entry, codepoints);
  };
}
