import type { SceneGraph, SceneGraphLike, CollectionKey, CollectionItem } from '@repo/engine/scene';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';

const COLLECTION_KEYS: readonly CollectionKey[] = ['fills', 'strokes', 'effects'];
const COLLECTION_KEY_SET = new Set<keyof NodeComponents>(COLLECTION_KEYS);

/**
 * The pre-scrub state of the nodes a live gesture is about to preview. The
 * SceneGraph shadow is reference-stable across unchanged component slots, so we
 * hold the node reference (no deep clone) and diff by identity at restore time.
 */
export type ScrubSnapshot = ReadonlyMap<string, BaseNode>;

/** Capture the affected nodes at scrub start. */
export function snapshotNodes(graph: SceneGraphLike, ids: readonly string[]): ScrubSnapshot {
  const snap = new Map<string, BaseNode>();
  for (const id of ids) {
    const node = graph.getNode(id);
    if (node) snap.set(id, node);
  }
  return snap;
}

/**
 * Revert previewed nodes to their captured state. Only components whose
 * reference actually changed since the snapshot are rewritten — structural
 * sharing makes "untouched" an O(1) identity check, so an unrelated component
 * (text fragment, path, children) is never touched. Scalar components go back
 * through `updateComponent`; array-backed collections (fills/strokes/effects)
 * per-item through `updateCollectionItem`.
 */
export function restoreNodes(graph: SceneGraph, snapshot: ScrubSnapshot): void {
  for (const [id, snapNode] of snapshot) {
    const cur = graph.getNode(id);
    if (!cur) continue;
    for (const key of Object.keys(snapNode.components) as (keyof NodeComponents)[]) {
      const snapComp = snapNode.components[key];
      if (snapComp === undefined) continue;
      if (cur.components[key] === snapComp) continue; // untouched (identity)
      if (COLLECTION_KEY_SET.has(key)) {
        restoreCollection(graph, id, key as CollectionKey, snapComp);
      } else {
        graph.updateComponent(id, key, snapComp as Partial<NonNullable<NodeComponents[typeof key]>>);
      }
    }
  }
}

/** Read the same-named `Item[]` slot from a `{ <key>: Item[] }` collection
 *  component through a record view, so the union key doesn't trip TS index
 *  narrowing (mirrors `applyOpToLocalScene`'s collection handling). */
function collectionItemsOf(component: unknown, key: CollectionKey): CollectionItem<CollectionKey>[] {
  const arr = (component as Record<string, unknown> | undefined)?.[key];
  return Array.isArray(arr) ? (arr as CollectionItem<CollectionKey>[]) : [];
}

function restoreCollection(graph: SceneGraph, id: string, key: CollectionKey, snapComp: unknown): void {
  const snapItems = collectionItemsOf(snapComp, key);
  const curItems = collectionItemsOf(graph.getNode(id)?.components[key], key);
  if (snapItems.length !== curItems.length) {
    // A scrub only patches item fields, never adds/removes — but if the lengths
    // ever diverge, rebuild from the snapshot rather than risk a misaligned
    // per-index patch.
    for (let i = curItems.length - 1; i >= 0; i--) graph.removeCollectionItem(id, key, i);
    snapItems.forEach((item, i) => graph.insertCollectionItem(id, key, item, i));
    return;
  }
  snapItems.forEach((item, i) => graph.updateCollectionItem(id, key, i, item));
}
