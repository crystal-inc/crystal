/**
 * resolveRenderFonts — re-attribute doc codepoints from the font they're
 * MARKED with to the font that will actually RENDER them, so the SDF bake
 * pipeline bakes the same (font → codepoints) sets the layout paints.
 *
 * The problem (BUG D — "white space instead of text"): `scanDocCodepoints`
 * buckets every codepoint under its marked font tuple. But at render time
 * `coverageSplit` re-routes any codepoint the marked font can't cover to a
 * fallback (Inter for Latin-ext/Cyrillic/Greek/Vietnamese, Noto for CJK). The
 * bake-trigger observers (`sdfReBakeObserver`, `createDocSdfExtractor`) drive
 * baking off the MARKED map, so the fallback font's atlas is never asked to
 * bake those codepoints — e.g. a Lobster node containing Greek "Ξξ" marks them
 * as Lobster, Lobster has no Greek, so they route to Inter at render time, but
 * Inter's Greek glyphs are never baked → they paint blank forever.
 *
 * The fix: redistribute the codepoint map through the SAME fallback resolution
 * the layout uses (`resolveFallbackFont`) so the bake set matches the render
 * set. A codepoint the marked family covers stays put; one it doesn't is moved
 * to its render-time fallback tuple. Inter (the universal fallback) then gets
 * its Greek/Cyrillic/… subsets baked, and the fallback runs paint instead of
 * blanking.
 *
 * Coverage predicate: `isCodepointCovered` (unicode-range metadata, the same
 * predicate `subsetLoadObserver` uses). It returns false for the bundled-Inter
 * canonical entry (no declared ranges) — which is exactly right here: an
 * Inter-marked codepoint resolves its fallback to Inter itself, so the tuple is
 * unchanged and the existing per-entry extractor bakes it via the canonical
 * face. Only NON-Inter families with genuinely-uncovered codepoints get
 * redistributed.
 */
import { fontTupleKey } from '@repo/engine/nodes';
import { isCodepointCovered } from '../harfbuzzjs/fontRegistry';
import { resolveFallbackFont } from './resolveFallbackFont';

/** Coverage predicate — injectable for tests. */
export type CodepointCoveredCheck = (
  family: string,
  weight: number,
  italic: boolean,
  codepoint: number,
) => boolean;

/** Fallback resolver — injectable for tests. */
export type FallbackResolver = (
  codepoint: number,
  weight: number,
  italic: boolean,
) => { family: string; weight: number; italic: boolean } | null;

/**
 * Redistribute a marked `tupleKey → codepoints` map (from `scanDocCodepoints`)
 * into a render-attributed map: each codepoint lands under the font that will
 * actually paint it. Pure transform — returns a fresh map, never mutates input.
 */
export function resolveRenderFonts(
  codepointsByTuple: ReadonlyMap<string, ReadonlySet<number>>,
  isCovered: CodepointCoveredCheck = isCodepointCovered,
  resolveFallback: FallbackResolver = resolveFallbackFont,
): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  const add = (key: string, cp: number): void => {
    let bucket = out.get(key);
    if (!bucket) {
      bucket = new Set<number>();
      out.set(key, bucket);
    }
    bucket.add(cp);
  };

  for (const [tupleKey, cps] of codepointsByTuple) {
    const parts = tupleKey.split('|');
    const family = parts[0];
    const weightStr = parts[1];
    const italicStr = parts[2];
    // Malformed key — pass its codepoints through untouched rather than drop.
    if (!family || !weightStr || !italicStr) {
      for (const cp of cps) add(tupleKey, cp);
      continue;
    }
    const weight = parseInt(weightStr, 10);
    const italic = italicStr === 'italic';

    for (const cp of cps) {
      if (isCovered(family, weight, italic, cp)) {
        add(tupleKey, cp);
        continue;
      }
      const fb = resolveFallback(cp, weight, italic);
      // No distinct fallback (none resolved, or it resolved back to this same
      // tuple — e.g. an Inter-marked codepoint) → keep on the marked tuple; the
      // per-entry extractor bakes it via the font's canonical face.
      if (
        !fb ||
        (fb.family === family && fb.weight === weight && fb.italic === italic)
      ) {
        add(tupleKey, cp);
        continue;
      }
      add(fontTupleKey(fb.family, fb.weight, fb.italic), cp);
    }
  }
  return out;
}
