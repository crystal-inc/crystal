/**
 * Shared observer shell for per-document font loading.
 *
 * The loader runs a `probe()` once at attach, then subscribes to scene mutations
 * and re-runs only when a dirty batch touched a text node. This module owns the
 * minimal `SceneLike` interface, the `hasTextNodeIn` gate, and the attach helper.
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
