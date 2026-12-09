/**
 * fontLoadObserver — closes the "new font family arrived after workspace
 * bootstrap" gap.
 *
 * `bootstrapDocumentFonts` scans the doc once on workspace open and loads every
 * (family, weight, italic) tuple it finds. This observer detects a brand-new
 * family showing up after bootstrap. Three real scenarios hit that gap:
 *
 *   1. **Multiplayer.** Peer A picks "Pacifico", types into a text node,
 *      and the CRDT change syncs to Peer B. The CRDT batch fires `subscribeAll`,
 *      this observer detects the new tuple, and
 *      `loader.ensureFontLoaded('Pacifico', ...)` registers it for layout.
 *
 *   2. **Paste / AI agent / programmatic insertion.** A non-picker code
 *      path commits text using a family the local session hasn't yet
 *      requested. Same fix applies — we don't care WHERE the new tuple
 *      came from, only that it landed in the scene.
 *
 *   3. **Undo restoring a deleted text node.** The text node held a font
 *      tuple that wasn't otherwise present in the doc; the LRU eviction
 *      released its store entry; the undo brings the node back. This
 *      observer detects the tuple on the next batch, ensures the font
 *      is loaded, and the user sees the restored text render correctly.
 *
 * Coalescing: `attempted` set keeps a per-tuple dedup so a CRDT burst
 * (multiplayer peer typing 50 chars in Pacifico) fires `ensureFontLoaded`
 * exactly once. The loader has its own coalescing for concurrent same-
 * tuple calls, but this avoids the per-batch redundant `loader.has(...)`
 * lookups too.
 *
 * No-op gates:
 *   - If the family is already registered in `fontRegistry` → skip the
 *     canonical load, but still request any missing unicode subset used by
 *     the document.
 *   - If the family isn't in the loader's manifest → loader's own no-op
 *     branch fires; we just log once and move on.
 */
import {
  fontTupleKey,
  scanNodesFontUsages,
  type BaseNode,
  type UsedFontUsage,
} from '@repo/engine/nodes';
import { createCacheScope } from '@repo/shared';
import {
  getRegistered,
  isBundledFont,
  isCodepointCovered,
} from '../harfbuzzjs/fontRegistry';
import type { FontLoader } from './fontLoader';
import { subscribeChangedTextNodes, type SceneLike } from './textNodeProbe';

interface AttachFontLoadObserverOpts {
  scene: SceneLike;
  loader: Pick<FontLoader, 'ensureFontLoaded' | 'ensureSubsetForCodepoint'>;
  /**
   * The font usages of `scene` as it stands at this call
   * (`scanDocFontUsages(scene)`), when the caller has already scanned it.
   * Replaces the attach-time scan of every text node: on a large page that
   * scan is the expensive part of opening it, and the caller usually needs
   * the same answer for its own warm-up. Omitted, the observer scans.
   */
  initialUsages?: readonly UsedFontUsage[];
}

/**
 * Subscribe to scene mutations and trigger lazy font loads for any new
 * (family, weight, italic) tuple introduced post-bootstrap. Returns an
 * unsubscribe function the caller invokes on page-switch / doc-close.
 *
 * Runs an immediate probe at attach time so a freshly-opened doc that
 * already references uncovered tuples (e.g. a CRDT replay handed us a
 * scene with text in fonts our bootstrap missed because the scan ran
 * before sync completed) gets covered without waiting for an edit.
 */
export function attachFontLoadObserver(
  opts: AttachFontLoadObserverOpts,
): () => void {
  const { scene, loader, initialUsages } = opts;
  let disposed = false;
  const cacheScope = createCacheScope();

  // Per-tuple attempt dedup. A settled rejection leaves the slot retryable in the
  // loader, but we don't want to retry-storm. Lives for the observer's
  // lifetime (= per-page); page switch attaches a fresh observer + fresh
  // dedup.
  const attempted = cacheScope.set<string>();
  const pendingCodepoints = cacheScope.map<string, Set<number>>();
  const attemptedCodepoints = cacheScope.set<string>();

  const ensureSubsets = (
    font: UsedFontUsage,
    codepoints: Iterable<number> = font.codepoints,
  ): void => {
    if (disposed) return;
    if (isBundledFont(font.family, font.weight, font.italic)) return;
    const tupleKey = fontTupleKey(font.family, font.weight, font.italic);
    for (const codepoint of codepoints) {
      if (isCodepointCovered(font.family, font.weight, font.italic, codepoint))
        continue;
      const attemptKey = `${tupleKey}|${codepoint}`;
      if (attemptedCodepoints.has(attemptKey)) continue;
      attemptedCodepoints.add(attemptKey);
      loader
        .ensureSubsetForCodepoint(
          font.family,
          font.weight,
          font.italic,
          codepoint,
        )
        .catch((err) => {
          // The loader clears its own in-flight entry on rejection. Mirror
          // that here so a later document mutation can retry after a transient
          // network failure without creating a retry loop in the same probe.
          attemptedCodepoints.delete(attemptKey);
          console.warn(
            `[fontLoadObserver] subset load failed for ${font.family} ${font.weight}${font.italic ? ' italic' : ''} U+${codepoint.toString(16).toUpperCase()}`,
            err,
          );
        });
    }
  };

  const probeUsages = (usages: readonly UsedFontUsage[]): void => {
    if (disposed) return;
    for (const font of usages) {
      const key = fontTupleKey(font.family, font.weight, font.italic);
      const pending = pendingCodepoints.get(key);
      // The canonical harfbuzzjs font handle is already registered (e.g. a
      // picker-loaded font, or one the bootstrap already warmed), so avoid
      // loading it again and only inspect the document's codepoints for deferred
      // subsets. Clear the attempt dedup: if this slot is later LRU-evicted
      // (registry dropped under memory pressure on a heavy-font doc), the next
      // probe must re-fetch it rather than treat it as permanently attempted
      // and leave it stuck on fallback / blank.
      if (getRegistered(font.family, font.weight, font.italic)) {
        attempted.delete(key);
        pendingCodepoints.delete(key);
        if (pending)
          for (const codepoint of font.codepoints) pending.add(codepoint);
        ensureSubsets(font, pending);
        continue;
      }
      if (pending) {
        for (const codepoint of font.codepoints) pending.add(codepoint);
        continue;
      }
      if (attempted.has(key)) continue;
      const requested = new Set(font.codepoints);
      pendingCodepoints.set(key, requested);
      attempted.add(key);
      // Fire-and-forget — registration wakes the layout/render pipeline. Errors
      // are non-fatal; log + move on so a
      // single bad family doesn't break the observer for all others.
      loader.ensureFontLoaded(font.family, font.weight, font.italic).then(
        () => {
          if (disposed || pendingCodepoints.get(key) !== requested) return;
          pendingCodepoints.delete(key);
          ensureSubsets(font, requested);
        },
        (err) => {
          if (!disposed && pendingCodepoints.get(key) === requested)
            pendingCodepoints.delete(key);
          console.warn(
            `[fontLoadObserver] font load failed for ${font.family} ${font.weight}${font.italic ? ' italic' : ''}`,
            err,
          );
        },
      );
    }
  };

  const probe = (nodes: Iterable<BaseNode>): void => {
    if (disposed) return;
    probeUsages(scanNodesFontUsages(nodes));
  };

  // Initial probe (covers the "doc scanned at bootstrap-then-CRDT-sync added
  // more text before observer attach" race AND the "page switched to a doc
  // with previously-unseen fonts" case) + the text-node-gated subscription.
  // A caller that already scanned this page hands its scan over instead of
  // having every text node read a second time.
  if (initialUsages) probeUsages(initialUsages);
  else probe(scene.getAllNodes().values());
  const detachProbe = subscribeChangedTextNodes(scene, (node) => probe([node]));
  return () => {
    if (disposed) return;
    disposed = true;
    detachProbe();
    cacheScope.dispose();
  };
}
