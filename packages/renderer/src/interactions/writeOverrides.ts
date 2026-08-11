import { getParentWorldOffset } from '@repo/engine/geometry';
import {
  COLLECTION_KEYS,
  type SceneGraphLike,
  type CollectionKey,
  type CollectionItem,
} from '@repo/engine/scene';
import type { BaseNode, NodeComponents, TransformComponent } from '@repo/engine/nodes';
import type { NodeComponentOverride } from '../core/PresenceProvider';

const COLLECTION_KEY_SET = new Set<keyof NodeComponents>(COLLECTION_KEYS);

/**
 * Apply the final gesture overlay to the committed SceneGraph — the single
 * write path a gesture's `commit` calls on pointerup. `overrides` is the same
 * `NodeComponentOverride` map presence carried during the drag (see
 * {@link NodeComponentOverride}): each present component is the ENTIRE component
 * value, layered wholesale over the committed node.
 *
 * Node targets only. Canvas preferences and variables use their domain-specific
 * live-edit projections and never enter this node overlay path.
 *
 * Per (id, override), for each component key present:
 * - `transform` → ids in `options.localTransformIds` are already parent-local
 *   and written verbatim. Every other transform has WORLD-space `x`/`y`, which
 *   are converted to the graph's LOCAL frame (world − parent world offset);
 *   the remaining fields (`width`/`height`/`rotation`/…) are written verbatim.
 * - `fills` / `strokes` / `effects` → written per-item via `updateCollectionItem`
 *   when the length matches, else the collection is cleared and reinserted.
 * - any other scalar component → `updateComponent(id, key, value)`.
 */
export function writeOverridesToGraph(
  graph: SceneGraphLike,
  overrides: ReadonlyMap<string, NodeComponentOverride>,
  options?: { readonly localTransformIds?: ReadonlySet<string> },
): void {
  for (const [id, override] of overrides) {
    const node = graph.getNode(id);
    if (!node) continue;
    for (const key of Object.keys(override) as (keyof NodeComponents)[]) {
      const value = override[key];
      if (value === undefined) continue;
      if (key === 'transform') {
        writeTransform(
          graph,
          node,
          value as TransformComponent,
          options?.localTransformIds?.has(id) ?? false,
        );
      } else if (COLLECTION_KEY_SET.has(key)) {
        writeCollection(graph, id, key as CollectionKey, value);
      } else {
        graph.updateComponent(id, key, value as Partial<NonNullable<NodeComponents[typeof key]>>);
      }
    }
  }
}

/**
 * Write a WORLD-space transform override into the graph's LOCAL frame.
 *
 * The render merge (`mergeLocalScene` /
 * `effectiveTransform.getEffectiveWorldTransform`) treats the override x/y as
 * world and, for the body, subtracts `effectiveBodyParentOffset` — i.e.
 * `getParentWorldOffset` of the parent the mirror draws the node under. This is
 * the INVERSE, writing the persistent local value the render was displaying: we
 * subtract the SAME `getParentWorldOffset` primitive, resolved against the node's
 * committed `parentId` (there is no LocalScene at commit-time write-back, and the
 * committed parent is authoritative — a reparent has already landed in the graph
 * by the time this runs, so `node.parentId` is the destination frame). The offset
 * MATH lives in one place, so the merge and the write-back can't drift.
 * `width` / `height` / `rotation` are local, written verbatim.
 */
function writeTransform(
  graph: SceneGraphLike,
  node: BaseNode,
  transform: TransformComponent,
  isLocal: boolean,
): void {
  if (isLocal) {
    graph.updateComponent(node.id, 'transform', transform);
    return;
  }
  const off = getParentWorldOffset(graph, node.parentId);
  const localTransform = {
    ...transform,
    x: transform.x - off.x,
    y: transform.y - off.y,
  };
  graph.updateComponent(node.id, 'transform', localTransform);
}

/** Read the same-named `Item[]` slot from a `{ <key>: Item[] }` collection
 *  component through a record view, so the union key doesn't trip TS index
 *  narrowing. */
function collectionItemsOf(component: unknown, key: CollectionKey): CollectionItem<CollectionKey>[] {
  const arr = (component as Record<string, unknown> | undefined)?.[key];
  return Array.isArray(arr) ? (arr as CollectionItem<CollectionKey>[]) : [];
}

/**
 * Write an array-backed component (fills / strokes / effects): patch per index
 * when the lengths match, else clear + reinsert from the override rather than
 * risk a misaligned per-index patch.
 */
function writeCollection(
  graph: SceneGraphLike,
  id: string,
  key: CollectionKey,
  value: unknown,
): void {
  const newItems = collectionItemsOf(value, key);
  const curItems = collectionItemsOf(graph.getNode(id)?.components[key], key);
  if (newItems.length !== curItems.length) {
    for (let i = curItems.length - 1; i >= 0; i--) graph.removeCollectionItem(id, key, i);
    newItems.forEach((item, i) => graph.insertCollectionItem(id, key, item, i));
    return;
  }
  newItems.forEach((item, i) => graph.updateCollectionItem(id, key, i, item));
}
