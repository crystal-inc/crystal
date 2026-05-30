/**
 * Shared observer shell for the per-doc font observers.
 *
 * `fontLoadObserver`, `subsetLoadObserver`, and `sdfReBakeObserver` all follow
 * the same skeleton: run a `probe()` once at attach, then subscribe to scene
 * mutations and re-run `probe()` only when a dirty batch touched a text node.
 * `createDocSdfExtractor` shares the same minimal scene shape. This module owns
 * the duplicated `SceneLike` interface, the `hasTextNodeIn` gate, and the
 * attach helper so the three observers stay in lockstep — each keeps its own
 * `probe` body (their dedup / coverage logic legitimately differs).
 */
import { hasComponent, type BaseNode } from '@repo/engine/nodes';

/** Minimal scene surface the observers + extractor read. */
export interface SceneLike {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  subscribeAll(cb: (dirtyIds: ReadonlySet<string>) => void): () => void;
}

/**
 * Quick predicate: do any of the dirty ids reference a node that currently
 * carries a `text` component? Bulk of mutations on a typical edit session are
 * non-text (selection, viewport, etc.) — this short-circuits cheaply before
 * the caller does its full doc rescan.
 */
export function hasTextNodeIn(scene: SceneLike, dirtyIds: ReadonlySet<string>): boolean {
  const all = scene.getAllNodes();
  for (const id of dirtyIds) {
    const node = all.get(id);
    if (node && hasComponent(node, 'text')) return true;
  }
  return false;
}

/**
 * Run `probe()` once immediately (covers the freshly-opened / page-switched
 * doc that already references the relevant fonts/codepoints with no subsequent
 * mutation), then subscribe to scene mutations and re-run `probe()` only when a
 * dirty batch touched a text node. Returns the unsubscribe function.
 */
export function attachTextNodeProbe(scene: SceneLike, probe: () => void): () => void {
  probe();
  return scene.subscribeAll((dirtyIds) => {
    if (!hasTextNodeIn(scene, dirtyIds)) return;
    probe();
  });
}
