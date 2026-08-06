/**
 * Establishing a component instance's whole-collection override from a value
 * write.
 *
 * An inheriting instance shows its variant's fills / strokes / effects and owns
 * none of them, so there is no item for a value writer to address. Any write
 * that targets one has to make the instance own the complete collection first —
 * the same whole-collection capture the appearance hooks perform, reached from
 * the other direction.
 *
 * Two rules come with it, and both are load-bearing because an override is
 * permanent and invisible: nothing in the UI tells an instance that owns its
 * appearance from one still following its component.
 *
 *  - A write that changes nothing must not leave one behind. A property field
 *    commits on blur, so focusing any appearance number and clicking away
 *    commits the value it already displayed.
 *  - A write that fails must not leave one behind either.
 *
 * Neither can be decided up front — the collection has to exist before the item
 * can be addressed — so the materialization carries what it replaced and the
 * caller discards it once the outcome is known.
 */

import { equalEffect, equalFill, equalStroke } from '@repo/paint';
import {
  materializeInstanceCollectionOverride,
  resolveInstanceCollectionItems,
  type CollectionKey,
  type SceneGraph,
} from '@repo/engine/scene';
import type { BindingTarget } from '@repo/engine/variables';

/** The collection a binding target addresses an item of, if any. */
export function collectionKeyForTarget(
  target: BindingTarget,
): CollectionKey | null {
  switch (target.kind) {
    case 'fill':
      return 'fills';
    case 'stroke':
    case 'borderSide':
      return 'strokes';
    case 'effect':
      return 'effects';
    default:
      return null;
  }
}

/**
 * Whether two collections hold the same rendered items. Per key, because each
 * collection has its own notion of equality — the same one the appearance hooks
 * use to reject a no-op edit.
 */
const ITEM_EQUALITY = {
  fills: equalFill,
  strokes: equalStroke,
  effects: equalEffect,
} as const satisfies {
  readonly [K in CollectionKey]: (a: never, b: never) => boolean;
};

function collectionsMatch(
  key: CollectionKey,
  a: readonly unknown[],
  b: readonly unknown[],
): boolean {
  if (a.length !== b.length) return false;
  const equal = ITEM_EQUALITY[key] as (x: unknown, y: unknown) => boolean;
  return a.every((item, index) => equal(item, b[index]));
}

/** A whole-collection override a write created, and the items it replaced. */
export interface Materialization {
  readonly key: CollectionKey;
  readonly inherited: readonly unknown[];
}

/**
 * Give an inheriting instance its own copy of the collection `target` addresses.
 * `null` when the target is not a collection item, the node is not an inheriting
 * instance, or it already owns that collection — in every one of those cases the
 * write proceeds unchanged and there is nothing to undo afterwards.
 */
export function materializeInheritedTargetCollection(
  graph: SceneGraph,
  nodeId: string,
  target: BindingTarget,
): Materialization | null {
  const key = collectionKeyForTarget(target);
  if (key === null) return null;
  const node = graph.getNode(nodeId);
  if (node === undefined) return null;
  // Whether this node is an instance that still inherits `key` is stated once,
  // inside `materializeInstanceCollectionOverride`, which returns false and
  // writes nothing for every other case.
  const inherited = resolveInstanceCollectionItems(graph, node, key);
  if (inherited === undefined) return null;
  return materializeInstanceCollectionOverride(graph, nodeId, key, inherited)
    ? { key, inherited }
    : null;
}

/** Put the instance back to inheriting when the write changed nothing. */
export function discardUnchangedMaterialization(
  graph: SceneGraph,
  nodeId: string,
  materialized: Materialization | null,
): void {
  if (materialized === null) return;
  const node = graph.getNode(nodeId);
  if (node === undefined) return;
  const now = resolveInstanceCollectionItems(graph, node, materialized.key);
  if (
    now !== undefined &&
    collectionsMatch(materialized.key, now, materialized.inherited)
  ) {
    graph.removeComponent(nodeId, materialized.key);
  }
}
