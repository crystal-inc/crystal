/**
 * subsetLoadObserver — closes the "type a Polish / Cyrillic / Vietnamese
 * character into a font whose latin-ext / cyrillic / vietnamese subset
 * hasn't been fetched yet" gap.
 *
 * The fontLoader's `ensureSubsetForCodepoint` machinery is plumbed end-to-
 * end (CSS / fontsource-API metadata cached → unicode-range parsed → lazy
 * fetch on demand) but until this observer landed it had NO production
 * consumer. Codepoints like `ż` (latin-ext) or `ё` (cyrillic) would shape
 * against the canonical latin TTF, resolve as `.notdef`, and render as
 * tofu boxes on canvas because no subsequent code asked the loader to
 * fetch the covering subset.
 *
 * Wiring:
 *   apps boot calls `attachSubsetLoadObserver(scene, loader)`. We
 *   subscribe to `scene.subscribeAll(dirtyIds)` — fires once per CRDT
 *   batch with the ids of every node that changed. When ANY dirty id
 *   corresponds to a text node, we rescan doc codepoints per (family,
 *   weight, italic) tuple, walk each tuple's codepoint set, and for any
 *   codepoint NOT already covered by a registered subset for that tuple
 *   we call `loader.ensureSubsetForCodepoint(...)`. The loader's
 *   coalescing semantics handle a typing burst that introduces N foreign
 *   chars from the same subset — one fetch, one registration. The
 *   subsequent `onFontRegistered` fires the existing SDF prewarm bridge
 *   which re-bakes the BitmapFont with the new glyphs.
 *
 *   Also runs the same probe on initial attachment, so a freshly-opened
 *   doc that already contains uncovered codepoints triggers subset loads
 *   without waiting for a mutation. Otherwise the bug "appears" only on
 *   first edit.
 */
import { hasComponent, scanDocCodepoints, type BaseNode } from '@repo/engine/nodes';
import { isCodepointCovered, isBundledFont } from '../harfbuzzjs/fontRegistry';
import type { FontLoader } from './fontLoader';

interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  subscribeAll(cb: (dirtyIds: ReadonlySet<string>) => void): () => void;
}

interface AttachSubsetLoadObserverOpts {
  scene: SceneLike;
  loader: Pick<FontLoader, 'ensureSubsetForCodepoint'>;
}

/**
 * Subscribe to scene mutations and trigger lazy subset fetches for
 * codepoints not covered by any registered subset of their tuple. Returns
 * an unsubscribe function the caller invokes on page-switch / doc-close.
 *
 * Runs an immediate probe at attach time so an open-with-foreign-text
 * scenario doesn't sit on tofu until the first edit.
 */
export function attachSubsetLoadObserver(
  opts: AttachSubsetLoadObserverOpts,
): () => void {
  const { scene, loader } = opts;

  // Per-(tuple|codepoint) attempt dedup. Without this, an already-failed
  // fetch (404, network blip) would re-fire on every observer tick because
  // the registry stays "uncovered" forever. Loader-side coalescing only
  // dedups CONCURRENT calls; a settled rejection leaves the slot
  // available for retry. The Set lives for the observer's lifetime so a
  // doc that triggers the same subset on every keystroke after a fetch
  // failure doesn't retry-storm.
  const attempted = new Set<string>();

  const probe = (): void => {
    const codepointsByTuple = scanDocCodepoints(scene);
    for (const [tupleKey, cps] of codepointsByTuple) {
      const [family, weightStr, italicStr] = tupleKey.split('|');
      if (!family || !weightStr || !italicStr) continue;
      const weight = parseInt(weightStr, 10);
      const italic = italicStr === 'italic';
      // Bundled full-coverage fonts (e.g. Inter) ship the whole TTF locally,
      // so remote per-subset fetching is always wasted work: glyphs they
      // cover bake per-char from the bundled binary via the re-bake observer,
      // and scripts they lack (CJK) route through the system-fallback chain.
      // Skipping the slot is what stops typing latin-ext/cyrillic/greek into
      // Inter from firing a redundant fontsource fetch + multi-hundred-glyph
      // full-subset bake (the multi-second stall). Intermediate Inter weights
      // (300/500/…) aren't bundled, so they still fetch normally.
      if (isBundledFont(family, weight, italic)) continue;
      for (const cp of cps) {
        const key = `${tupleKey}|${cp}`;
        // Subset already loaded + covers this cp. Clear the attempt dedup so a
        // later LRU eviction of the subset (registry entry dropped under
        // memory pressure) re-enables the fetch on the next probe instead of
        // leaving the codepoint stuck on fallback / blank.
        if (isCodepointCovered(family, weight, italic, cp)) {
          attempted.delete(key);
          continue;
        }
        if (attempted.has(key)) continue;
        attempted.add(key);
        // Fire-and-forget — the loader's own listeners + the SDF prewarm
        // bridge handle the re-bake once the subset binary lands and
        // registers. Errors are absorbed (network failures shouldn't
        // wedge the observer).
        loader.ensureSubsetForCodepoint(family, weight, italic, cp).catch((err) => {
          console.warn(
            `[subsetLoadObserver] subset fetch failed for ${family} ${weight}${italic ? ' italic' : ''} cp=${cp.toString(16)}`,
            err,
          );
        });
      }
    }
  };

  // Initial probe so open-with-uncovered-text loads subsets immediately.
  probe();

  return scene.subscribeAll((dirtyIds) => {
    if (!hasTextNodeIn(scene, dirtyIds)) return;
    probe();
  });
}

function hasTextNodeIn(scene: SceneLike, dirtyIds: ReadonlySet<string>): boolean {
  const all = scene.getAllNodes();
  for (const id of dirtyIds) {
    const node = all.get(id);
    if (node && hasComponent(node, 'text')) return true;
  }
  return false;
}
