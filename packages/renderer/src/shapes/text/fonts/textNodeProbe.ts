/**
 * Shared observer shell for per-document font loading.
 *
 * The loader probes every node once at attach (or takes that page scan from
 * its caller), then subscribes to scene mutations and probes only the text
 * nodes a batch changed. This module owns the minimal `SceneLike` interface
 * and the subscription that schedules those probes.
 */
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { measureDevWork } from '@repo/shared';

const FONT_PROBE_SLICE_MS = 4;

/** Minimal scene surface the observers + extractor read. */
export interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  getNode(id: string): BaseNode | undefined;
  subscribeAll(
    cb: (
      dirtyIds: ReadonlySet<string>,
      batch?: { readonly transformOnly: boolean },
    ) => void,
  ): () => void;
}

/**
 * Probe just the text nodes each batch changed. The attach-time probe of the
 * whole page is the caller's, so a caller that already holds that page's scan
 * does not pay for a second one.
 *
 * Only the changed nodes: a probe reads each node's whole text document, and
 * re-reading every text in the document whenever any one of them changed made
 * dropping a dragged selection on a large page cost one full-document scan
 * (18 s on modern-100k) for text that had only moved.
 */
export function subscribeChangedTextNodes(
  scene: SceneLike,
  probe: (node: BaseNode) => void,
): () => void {
  const pending = new Set<string>();
  let task: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (task === null && pending.size > 0) task = setTimeout(drain, 0);
  };
  const drain = () => {
    task = null;
    measureDevWork('fonts.probe-changed-text', () => {
      const deadline = performance.now() + FONT_PROBE_SLICE_MS;
      for (const id of pending) {
        pending.delete(id);
        const node = scene.getNode(id);
        if (node && hasComponent(node, 'text')) probe(node);
        if (performance.now() >= deadline) break;
      }
    });
    schedule();
  };
  const unsubscribe = scene.subscribeAll((dirtyIds, batch) => {
    // Transforms cannot change the fonts. Leave live text reads and load
    // dispatch to a task outside the document transaction.
    if (batch?.transformOnly) return;
    for (const id of dirtyIds) pending.add(id);
    schedule();
  });
  return () => {
    unsubscribe();
    if (task !== null) clearTimeout(task);
    pending.clear();
  };
}
