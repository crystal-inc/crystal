/**
 * Shared observer shell for per-document font loading.
 *
 * The loader probes every node once at attach, then subscribes to scene
 * mutations and probes only the text nodes a batch changed. This module owns
 * the minimal `SceneLike` interface, the `changedTextNodes` gate, and the
 * attach helper.
 */
import { hasComponent, type BaseNode } from '@repo/engine/nodes';

/** Minimal scene surface the observers + extractor read. */
export interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  subscribeAll(
    cb: (
      dirtyIds: ReadonlySet<string>,
      batch?: { readonly transformOnly: boolean },
    ) => void,
  ): () => void;
}

/**
 * The text nodes among a batch's dirty ids. A batch that changed nothing but
 * transforms has none worth reading: moving text cannot change the fonts or
 * the characters it uses.
 */
export function changedTextNodes(
  scene: SceneLike,
  dirtyIds: ReadonlySet<string>,
  batch?: { readonly transformOnly: boolean },
): BaseNode[] {
  if (batch?.transformOnly) return [];
  const all = scene.getAllNodes();
  const changed: BaseNode[] = [];
  for (const id of dirtyIds) {
    const node = all.get(id);
    if (node && hasComponent(node, 'text')) changed.push(node);
  }
  return changed;
}

/**
 * Probe every node once immediately (covers the freshly-opened / page-switched
 * doc that already references the relevant fonts/codepoints with no subsequent
 * mutation), then probe just the text nodes each later batch changed.
 *
 * Only the changed nodes: a probe reads each node's whole text document, and
 * re-reading every text in the document whenever any one of them changed made
 * dropping a dragged selection on a large page cost one full-document scan
 * (18 s on modern-100k) for text that had only moved.
 */
export function attachTextNodeProbe(
  scene: SceneLike,
  probe: (nodes: Iterable<BaseNode>) => void,
): () => void {
  probe(scene.getAllNodes().values());
  return scene.subscribeAll((dirtyIds, batch) => {
    const changed = changedTextNodes(scene, dirtyIds, batch);
    if (changed.length > 0) probe(changed);
  });
}
