/**
 * sdfReBakeObserver — closes the "type new characters into already-baked
 * font" gap in the dynamic SDF pipeline.
 *
 * Without this, the prewarm bridge fires exactly once per
 * `(family, weight, italic)` tuple — at font-registration time — and the
 * resulting BitmapFont's `chars` dict is frozen to the codepoints present in
 * the doc at that instant. Any subsequent text edit that introduces a new
 * codepoint (typing "World" into a node that contained "Hello") produces a
 * BitmapText for those characters that PixiJS's char lookup misses,
 * rendering as nothing (the chars dict has no entry to draw, no `.notdef`
 * fallback exists at this layer). A page reload re-scans the doc and the
 * fresh bake covers everything; the user sees the rendering "fix itself"
 * after reload but it was never persistent.
 *
 * Wiring:
 *   apps boot calls `attachSdfReBakeObserver(scene, prewarm)`. We subscribe
 *   to `scene.subscribeAll(dirtyIds)` — fires once per CRDT batch with the
 *   ids of every node that changed. When ANY dirty id corresponds to a
 *   text node, we re-fire `prewarm.onFontRegistered(entry)` for every
 *   currently-registered font binary. The prewarm extractor rescans the doc fresh on each call,
 *   sees the new codepoints, the worker re-bakes, and
 *   `buildDynamicBitmapFont` replaces the BitmapFont in PixiJS's Cache
 *   (it destroys the prior font + re-`Cache.set`s under the same key).
 *
 *   Cost model: a typing burst of N characters into ONE text node fires N
 *   observer callbacks (CRDT batch per keystroke). The early-exit checks
 *   (text-node-touched? any cached font tuple needing re-bake?) keep the
 *   common case cheap; the actual re-bake fires once per batch only when
 *   it's needed.
 *
 * Why not just listen on `onFontRegistered`? That fires when a NEW subset
 * binary registers (e.g. the subset-load observer's lazy-fetch on a Polish
 * codepoint into latin-ext). It does NOT cover the typed-new-character case
 * in an already-loaded subset — no new font binary registers, so
 * onFontRegistered stays silent. This observer fills exactly that gap.
 */
import { type BitmapFont } from 'pixi.js';
import { fontTupleKey, scanDocCodepoints } from '@repo/engine/nodes';
import { getCachedMsdfBitmapFont } from '../keys';
import { getAllRegistered } from '../harfbuzzjs/fontRegistry';
import { resolveRenderFonts } from '../fonts/resolveRenderFonts';
import { attachTextNodeProbe, type SceneLike } from '../fonts/textNodeProbe';
import type { SdfPrewarm } from './sdfPrewarm';

interface AttachSdfReBakeObserverOpts {
  scene: SceneLike;
  prewarm: SdfPrewarm;
}

/**
 * Subscribe to scene mutations and trigger SDF re-bakes when text content
 * gains codepoints not covered by the current BitmapFont. Returns an
 * unsubscribe function the caller invokes on page-switch / doc-close.
 */
export function attachSdfReBakeObserver(
  opts: AttachSdfReBakeObserverOpts,
): () => void {
  const { scene, prewarm } = opts;
  const inFlight = new Map<string, Promise<void>>();
  // NEGATIVE-COVERAGE CACHE (the no-glyph retry loop, user-reported spike).
  // A doc codepoint the font simply has NO GLYPH for never lands in
  // `font.chars`, so the naive diff (docCps − chars) re-queued a futile worker
  // bake on EVERY scene mutation — a tiny workspace with one such character
  // spiked 60–100 ms recurrently. After an attempt, whatever is STILL absent
  // from `chars` is recorded per-BitmapFont-INSTANCE and skipped. Keyed by the
  // font object in a WeakMap so the cache self-invalidates exactly when a
  // retry becomes legitimate: a full re-bake / subset merge installs a NEW
  // BitmapFont instance (a later-arriving subset may genuinely cover the cp),
  // while the in-place append path mutates the same instance (cache holds).
  const unbakeable = new WeakMap<object, Set<number>>();

  // The per-tuple bake pass: for every registered font, append any doc
  // codepoints its atlas is missing. Called on each scene mutation AND once at
  // attach. The attach call matters because a pre-populated doc (page reload,
  // undo-to-state) carries codepoints needing a bake with NO subsequent
  // mutation to drive subscribeAll — and critically it covers boot-registered
  // Inter, whose `onFontRegistered` fired before the doc was attached, so the
  // prewarm bridge never baked the doc's Inter-fallback codepoints (e.g. Greek
  // in a Lobster node → Inter). Without the attach pass those paint blank
  // forever (BUG D).
  const runReBakePass = (): void => {
    const registered = getAllRegistered();
    // Per-call rescan of doc codepoints — cheap (PM JSON walk, no Yjs read
    // amplification per the scanDocCodepoints contract) and exactly what
    // `createDocSdfExtractor` does inside `prewarm.onFontRegistered` anyway.
    // Doing it once here lets us early-exit per tuple BEFORE entering the
    // prewarm path, saving worker spin-up for tuples whose codepoint set
    // didn't actually grow.
    //
    // `resolveRenderFonts` re-attributes codepoints from their marked font to
    // the font that will actually render them — so a Lobster node's Greek
    // "Ξξ" (Lobster has no Greek) lands under Inter here and Inter's Greek
    // subset gets baked, matching coverageSplit's render-time fallback. Without
    // this, the fallback font's atlas is never asked to bake those glyphs and
    // they paint blank forever (BUG D).
    const codepointsByTuple = resolveRenderFonts(scanDocCodepoints(scene));

    // Coalesce sibling registry entries for the same (family, weight,
    // italic) tuple — the rebake refreshes ALL subsets at once (the
    // extractor buckets each codepoint into its covering subset), so
    // firing the prewarm twice for the same tuple would do redundant
    // work. Pick the CANONICAL entry per tuple as the representative
    // (subsetTag === undefined wins); fall back to the first encountered
    // subset entry only when no canonical is registered. Stable order
    // within each bucket so the tie-breaker is deterministic regardless
    // of `getAllRegistered()` enumeration order.
    const seenTuples = new Set<string>();
    const canonicalFirst = [...registered].sort((a, b) => {
      const aCanon = a.subsetTag === undefined ? 0 : 1;
      const bCanon = b.subsetTag === undefined ? 0 : 1;
      return aCanon - bCanon;
    });

    for (const entry of canonicalFirst) {
      const tupleKey = fontTupleKey(entry.family, entry.weight, entry.italic);
      if (seenTuples.has(tupleKey)) continue;
      seenTuples.add(tupleKey);

      const docCps = codepointsByTuple.get(tupleKey);
      if (!docCps || docCps.size === 0) continue;

      // Compare doc codepoints against the BitmapFont's current chars dict
      // — if every doc codepoint is already covered, the bake is up-to-date
      // and we skip. The chars dict is keyed by character (String.fromCodePoint
      // of the codepoint) per the convention in `sdfFontBuilder.ts`.
      const font = getCachedMsdfBitmapFont(entry.family, entry.weight, entry.italic);
      const covers = font ? coversAll(font, docCps) : null;
      if (font && covers) continue;

      // Coalesce — never spin up a parallel re-bake for the same tuple.
      if (inFlight.has(tupleKey)) continue;

      // If a BitmapFont already exists for this slot, attempt the FAST
      // incremental-append path first. It re-uses the existing atlas page
      // textures and only invokes the worker for the new codepoints
      // (~5ms total for typing one new character). When it returns false,
      // the atlas is out of space and we fall back to the full re-bake.
      // Without an existing font (first paint after registration, or post-
      // eviction), there's nothing to append into — go straight to the
      // full bake.
      //
      // Compute the exact new-codepoint set (doc cps minus those already in
      // font.chars) and pass it through to `tryAppendNewCodepoints`. The
      // previous design re-queried the eager extractor inside the prewarm,
      // which for Inter returned ~2857 codepoints (full cmap) — typing one
      // Polish char triggered a 2762-glyph worker bake taking 5-15s. Now
      // the bake is scoped to exactly what the user just typed.
      const fontCharsDict = font ? (font.chars as Record<string, unknown>) : null;
      const newCps = new Set<number>();
      if (fontCharsDict) {
        const knownUnbakeable = unbakeable.get(font as object);
        for (const cp of docCps) {
          if (knownUnbakeable?.has(cp)) continue; // attempted before, no glyph
          if (!(String.fromCodePoint(cp) in fontCharsDict)) newCps.add(cp);
        }
        if (newCps.size === 0) continue;
      }

      const work = (font
        ? prewarm
            .tryAppendNewCodepoints(entry, font, newCps)
            .then((appended) => {
              if (!appended) {
                // Structural failure (atlas out of space / no atlas state) —
                // the full re-bake installs a FRESH BitmapFont instance, so
                // the negative cache resets with it (correct: the rebuilt
                // atlas may lay out differently).
                return prewarm.onFontRegistered(entry);
              }
              // Append "succeeded" — anything STILL absent from `chars` was
              // dropped as a genuine no-glyph codepoint (the append filters
              // via `nominalGlyph` before ever calling the worker). Record it
              // per font instance so the next scene mutation skips it instead
              // of re-diffing + re-queueing forever (the user-visible spike
              // loop on a doc containing one such character).
              const dict = font.chars as Record<string, unknown>;
              const still = [...newCps].filter(
                (cp) => !(String.fromCodePoint(cp) in dict),
              );
              if (still.length > 0) {
                const set = unbakeable.get(font as object) ?? new Set<number>();
                for (const cp of still) set.add(cp);
                unbakeable.set(font as object, set);
              }
              return undefined;
            })
        : prewarm.onFontRegistered(entry)
      )
        .catch((err) => {
          console.warn(
            `[sdfReBakeObserver] re-bake failed for ${entry.family} ${entry.weight}${entry.italic ? ' italic' : ''}`,
            err,
          );
        })
        .finally(() => {
          inFlight.delete(tupleKey);
        });
      inFlight.set(tupleKey, work);
    }
  };

  // Initial pass over the already-loaded doc (see runReBakePass doc) + the
  // text-node-gated subscription.
  return attachTextNodeProbe(scene, runReBakePass);
}

/**
 * True when the BitmapFont's chars dict already has an entry for every
 * codepoint in `cps`. The chars dict is keyed by character, so we compare
 * via `String.fromCodePoint(cp)` lookups — same shape `sdfFontBuilder.ts`
 * uses to populate it.
 */
function coversAll(font: BitmapFont, cps: ReadonlySet<number>): boolean {
  // PixiJS exposes `font.chars` as a dictionary keyed by character.
  const chars = font.chars as Record<string, unknown> | undefined;
  if (!chars) return false;
  for (const cp of cps) {
    if (!(String.fromCodePoint(cp) in chars)) return false;
  }
  return true;
}
