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
 *
 * Multi-subset awareness: a slot (family, weight, italic) may have multiple
 * registered binaries — typically `latin` as canonical plus `latin-ext` /
 * `cyrillic` / `vietnamese` / ... as subset entries, each carrying a
 * `unicodeRanges`. The extractor buckets each doc codepoint by the subset
 * whose declared range covers it via `getCoveringFont`, returns
 * `Map<RegisteredFont, Map<codepoint, glyphId>>` so the prewarm can do
 * one worker call per subset and merge the slices into a single
 * BitmapFont. Without this routing, all codepoints would shape against
 * the just-registered entry's typeface — ASCII chars through a
 * latin-ext-only TTF would resolve to `.notdef` and silently lose
 * coverage on every new subset arrival.
 */
import type { BaseNode } from '@repo/engine/nodes';
import type { RegisteredFont } from '../harfbuzzjs/fontRegistry';
import { getCoveringFont } from '../harfbuzzjs/fontRegistry';
import { shapeCodepointsToGlyphs } from '../harfbuzzjs/shapeCodepointsToGlyphs';
import { fontTupleKey, scanDocCodepoints } from '../fonts/scanDocCodepoints';
import { isStaticMsdfFont } from '../msdf';
import type { ExtractedGlyphsByTypeface } from './sdfPrewarm';

interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
}

/**
 * Build the per-font glyph extractor for a single open doc. The returned
 * callback is what `initSdfPrewarmHost` consumes — on each font
 * registration, it walks the doc fresh, finds the codepoints for that
 * `(family, weight, italic)` tuple, buckets them by their covering
 * subset typeface, and returns one `(codepoint → glyphId)` map per
 * typeface so the prewarm can do one worker bake per subset.
 *
 * Returning an empty map short-circuits the SDF generation pipeline in
 * `createSdfPrewarm.onFontRegistered`, so fonts unused by the open doc
 * cost nothing beyond a single scan walk.
 */
export function createDocSdfExtractor(
  scene: SceneLike,
): (entry: RegisteredFont) => Promise<ExtractedGlyphsByTypeface> {
  return async (entry) => {
    // Bundled STATIC MSDF (e.g. Inter) takes precedence over dynamic worker
    // bake. Without this guard the worker would re-rasterize the same
    // (family, weight, italic) tuple from the just-loaded TTF, register it
    // under a competing fontFamily, and overwrite the higher-quality static
    // entry in the registry — wasting ~100-500ms of worker time per variant
    // and silently swapping crisp pre-baked atlases for runtime-baked ones.
    //
    // CRITICALLY this checks `source === 'static'`, NOT mere presence —
    // a DYNAMIC MSDF tuple (worker-baked from TTF) MUST be allowed to
    // re-enter this extractor when a new subset entry arrives (latin-ext,
    // cyrillic, …). The dynamic BitmapFont's chars dict is the union of
    // codepoints across whichever subsets had been registered at the time
    // of the last bake; without re-baking, the freshly-fetched subset's
    // glyphs would never make it into the dict and would render as
    // `.notdef` boxes (the original ł/ś-don't-render-after-edit bug).
    if (isStaticMsdfFont(entry.family, entry.weight, entry.italic)) return new Map();
    const codepointMap = scanDocCodepoints(scene);
    const key = fontTupleKey(entry.family, entry.weight, entry.italic);
    const codepoints = codepointMap.get(key);
    if (!codepoints || codepoints.size === 0) return new Map();

    // Bucket doc codepoints by the registered subset (typeface) that should
    // shape them. `getCoveringFont` walks the slot's registry entries —
    // first one whose `unicodeRanges` cover the codepoint wins, falling
    // back to the canonical (no-range) entry. Codepoints with no covering
    // registered subset get dropped silently — they will render as
    // `.notdef` boxes on canvas, signalling that the font genuinely
    // doesn't have those characters (e.g. CJK on Inter). Future work
    // would route them to a system fallback chain.
    const cpsByTypeface = new Map<RegisteredFont, Set<number>>();
    for (const cp of codepoints) {
      const covering = getCoveringFont(entry.family, entry.weight, entry.italic, cp);
      if (!covering) continue;
      let bucket = cpsByTypeface.get(covering);
      if (!bucket) {
        bucket = new Set<number>();
        cpsByTypeface.set(covering, bucket);
      }
      bucket.add(cp);
    }
    if (cpsByTypeface.size === 0) return new Map();

    // Shape each bucket through ITS typeface — independent cmap lookups,
    // parallel awaits. The per-typeface shape calls each instantiate their
    // own throwaway ck.Font handle.
    const out: ExtractedGlyphsByTypeface = new Map();
    const entries = [...cpsByTypeface.entries()];
    const shaped = await Promise.all(
      entries.map(([typefaceEntry, cps]) => shapeCodepointsToGlyphs(typefaceEntry, cps)),
    );
    for (let i = 0; i < entries.length; i++) {
      out.set(entries[i]![0], shaped[i]!);
    }
    return out;
  };
}
