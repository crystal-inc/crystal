/**
 * fontLoadObserver — closes the "new font family arrived after workspace
 * bootstrap" gap.
 *
 * `bootstrapDocumentFonts` scans the doc ONCE on workspace open and warms
 * every (family, weight, italic) tuple it finds. After that initial pass
 * the runtime observers handle per-codepoint loads (`subsetLoadObserver`)
 * and per-codepoint re-bakes (`sdfReBakeObserver`) — but NOTHING detects
 * a brand-new family showing up post-bootstrap. Three real scenarios hit
 * that gap:
 *
 *   1. **Multiplayer.** Peer A picks "Pacifico", types into a text node,
 *      and the CRDT change syncs to Peer B. Peer B's TextShape re-renders
 *      → `getRegistered('Pacifico', ...)` returns nothing → text invisible
 *      until Peer B refreshes the tab. With this observer: the CRDT batch
 *      fires `subscribeAll`, we detect the new tuple, fire
 *      `loader.ensureFontLoaded('Pacifico', ...)`, the subsequent
 *      `onFontRegistered` triggers prewarm → SDF bake → text renders.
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
 *   - If the family is already registered in `fontRegistry` → skip (the
 *     existing pipeline handles it).
 *   - If the family isn't in the loader's manifest → loader's own no-op
 *     branch fires; we just log once and move on.
 */
import { hasComponent, scanDocFonts, type BaseNode, type UsedFont } from '@repo/engine/nodes';
import { getRegistered } from '../harfbuzzjs/fontRegistry';
import { hasMsdfFont, findNearestMsdfInFamily } from '../msdf';
import type { FontLoader } from './fontLoader';

interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  subscribeAll(cb: (dirtyIds: ReadonlySet<string>) => void): () => void;
}

interface AttachFontLoadObserverOpts {
  scene: SceneLike;
  loader: Pick<FontLoader, 'ensureFontLoaded'>;
}

function tupleKey(font: UsedFont): string {
  return `${font.family}|${font.weight}|${font.italic ? 'italic' : 'normal'}`;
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
  const { scene, loader } = opts;

  // Per-tuple attempt dedup. Same pattern as `subsetLoadObserver`'s
  // `attempted` Set — a settled rejection leaves the slot retryable in the
  // loader, but we don't want to retry-storm. Lives for the observer's
  // lifetime (= per-page); page switch attaches a fresh observer + fresh
  // dedup.
  const attempted = new Set<string>();

  const probe = (): void => {
    const tuples = scanDocFonts(scene);
    for (const font of tuples) {
      const key = tupleKey(font);
      // Exact tuple already has an MSDF (worker bake committed) — nothing to
      // load. Clear the attempt dedup: if this slot is later LRU-evicted
      // (registry + atlas dropped under memory pressure on a heavy-font doc),
      // the next probe must re-fetch it rather than treat it as permanently
      // attempted and leave it stuck on the Inter fallback / blank.
      if (hasMsdfFont(font.family, font.weight, font.italic)) {
        attempted.delete(key);
        continue;
      }
      // ANY variant of this family already has MSDF — the family was
      // bootstrapped, the exact tuple just hasn't finished baking yet.
      // Example: Inter Regular has registered + baked but Inter italic
      // bake is still in flight (kicked off by `bootstrapInterFromMsdf`
      // registering the italic TTF). Firing `ensureFontLoaded` here would
      // either no-op (the
      // loader's in-flight coalesce) OR — worse — race against the
      // bundled bootstrap and double-register from fontsource. Skip.
      if (findNearestMsdfInFamily(font.family, font.weight, font.italic)) continue;
      // No MSDF anywhere for the family, but the harfbuzzjs font handle is
      // already registered (e.g. picker-loaded font whose bake hasn't
      // completed). The SDF prewarm bridge is already wired against that
      // registration — skip to avoid double-firing the loader. Clear the dedup
      // for the same eviction-recovery reason as the baked branch above.
      if (getRegistered(font.family, font.weight, font.italic)) {
        attempted.delete(key);
        continue;
      }
      if (attempted.has(key)) continue;
      attempted.add(key);
      // Fire-and-forget — the loader's onFontRegistered hookup drives the
      // rest of the pipeline (harfbuzzjs Font registration + prewarm +
      // BitmapFont install). Errors are non-fatal; log + move on so a
      // single bad family doesn't break the observer for all others.
      loader.ensureFontLoaded(font.family, font.weight, font.italic).catch((err) => {
        console.warn(
          `[fontLoadObserver] font load failed for ${font.family} ${font.weight}${font.italic ? ' italic' : ''}`,
          err,
        );
      });
    }
  };

  // Initial probe — covers the "doc scanned at bootstrap-then-CRDT-sync
  // added more text before observer attach" race AND the "page switched
  // to a doc with previously-unseen fonts" case.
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
