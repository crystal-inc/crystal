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
import { hasComponent, fontTupleKey, scanDocCodepoints, type BaseNode } from '@repo/engine/nodes';
import { getCachedMsdfBitmapFont } from '../keys';
import { getAllRegistered } from '../harfbuzzjs/fontRegistry';
import { resolveRenderFonts } from '../fonts/resolveRenderFonts';
import type { SdfPrewarm } from './sdfPrewarm';

interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  subscribeAll(cb: (dirtyIds: ReadonlySet<string>) => void): () => void;
}

export interface AttachSdfReBakeObserverOpts {
  scene: SceneLike;
  prewarm: SdfPrewarm;
}

/**
 * Subscribe to scene mutations and trigger SDF re-bakes when text content
 * gains codepoints not covered by the current BitmapFont. Returns an
 * unsubscribe function the caller invokes on page-switch / doc-close.
 */
let observerInstanceCounter = 0;

export function attachSdfReBakeObserver(
  opts: AttachSdfReBakeObserverOpts,
): () => void {
  const obsId = ++observerInstanceCounter;
  const { scene, prewarm } = opts;
  const sceneTag = (scene as unknown as { __debugTag?: string }).__debugTag ?? 'untagged';
  console.log(`[sdf-debug] reBakeObserver.attach obsId=${obsId} sceneTag=${sceneTag}`);
  const inFlight = new Map<string, Promise<void>>();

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
      // [sdf-debug] Probe #2 — per-tuple gating decision.
      console.log('[sdf-debug] reBakeObserver.tupleCheck', {
        tupleKey,
        docCpCount: docCps.size,
        docCps: Array.from(docCps),
        fontInCache: Boolean(font),
        existingCharCount: font ? Object.keys(font.chars ?? {}).length : 0,
        coversAllDocCps: covers,
        inFlight: inFlight.has(tupleKey),
      });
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
        for (const cp of docCps) {
          if (!(String.fromCodePoint(cp) in fontCharsDict)) newCps.add(cp);
        }
        if (newCps.size === 0) continue;
      }

      // [sdf-debug] Probe #3 — choosing append-vs-full-rebake path.
      console.log('[sdf-debug] reBakeObserver.dispatch', {
        tupleKey,
        path: font ? 'tryAppendNewCodepoints' : 'onFontRegistered (full)',
        newCpCount: newCps.size,
      });
      const work = (font
        ? prewarm
            .tryAppendNewCodepoints(entry, font, newCps)
            .then((appended) => {
              // [sdf-debug] Probe #4 — append-path outcome.
              console.log('[sdf-debug] reBakeObserver.appendResult', {
                tupleKey,
                appended,
                charsAfter: Object.keys(font.chars ?? {}).length,
              });
              return appended ? undefined : prewarm.onFontRegistered(entry);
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

  // Initial pass over the already-loaded doc (see runReBakePass doc).
  runReBakePass();

  const innerUnsub = scene.subscribeAll((dirtyIds) => {
    const textTouched = hasTextNodeIn(scene, dirtyIds);
    const dirtyArr = Array.from(dirtyIds);
    console.log(`[sdf-debug] reBakeObserver.subscribeAll obsId=${obsId} sceneTag=${sceneTag} dirtyCount=${dirtyIds.size} dirtyIds=${dirtyArr.slice(0, 5).join(',')}${dirtyArr.length > 5 ? '...' : ''} textNodeTouched=${textTouched}`);
    if (!textTouched) return;
    runReBakePass();
  });

  return () => {
    console.log(`[sdf-debug] reBakeObserver.unsub obsId=${obsId} sceneTag=${sceneTag}`);
    innerUnsub();
  };
}

/**
 * Quick predicate: do any of the dirty ids reference a node that currently
 * carries a `text` component? Bulk of mutations on a typical edit session
 * are non-text (selection, viewport, etc.) — this short-circuits cheaply
 * before we do the full doc rescan.
 */
function hasTextNodeIn(scene: SceneLike, dirtyIds: ReadonlySet<string>): boolean {
  const all = scene.getAllNodes();
  for (const id of dirtyIds) {
    const node = all.get(id);
    if (node && hasComponent(node, 'text')) return true;
  }
  return false;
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

// Re-export for callers that want to drive their own observer behaviour but
// share the same coverage predicate (e.g. tests, future telemetry).
export const _internals = { coversAll, hasTextNodeIn };
