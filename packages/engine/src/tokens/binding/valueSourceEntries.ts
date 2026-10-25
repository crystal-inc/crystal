/**
 * Low-level primitives for value-source metadata. Mutate the `valueSources`
 * component on a node — nothing else. NO resolve, NO write to the bound
 * property. Higher-level apply code orchestrates write-entry + resolve + write
 * around these.
 *
 * Stamps a `referenceId` onto the matching collection item (fill/stroke/effect)
 * when needed so the item and its `bindingTargetKey` share identity — the SAME
 * identity contract `writeResolvedValue` relies on for collection lookups.
 */

import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import { hasComponent } from '../../nodes/guards';
import type { ValueSource } from '../../nodes/types';
import type { ColorModifier } from '../types';
import { findReferences } from '../source/references';
import { bindingTargetKey, type BindingTarget } from './targets';
import { targetCollectionLocator, readCollection } from './collection';

export interface ValueSourceWrite {
  target: BindingTarget;
  source: string;
  subField?: string;
  modifier?: ColorModifier;
}

/** Every Token path that can trigger re-materialization of this source. */
export function valueSourceReferences(source: ValueSource): readonly string[] {
  const paths = new Set(findReferences(source.source));
  if (source.modifier !== undefined) {
    for (const path of findReferences(source.modifier.value)) paths.add(path);
    if (source.modifier.type === 'mix') {
      for (const path of findReferences(source.modifier.color)) paths.add(path);
    }
  }
  return [...paths];
}

/**
 * Add (or overwrite) a value-source entry on the node. Stamps a `referenceId`
 * onto the matching collection item (fill/stroke/effect) when needed so the
 * item and the entry key share identity.
 *
 * Single-entry convenience wrapper around `writeValueSourceEntries`.
 */
export function writeValueSourceEntry(
  graph: SceneGraphLike,
  nodeId: string,
  write: ValueSourceWrite,
): void {
  writeValueSourceEntries(graph, nodeId, [write]);
}

/**
 * Batched version. **Required** for fanouts (composite binding) — writing N
 * entries via N sequential single-entry calls inside a single transaction would
 * have each call read the same stale `existing` snapshot (the shadow doesn't
 * rebuild until the transaction commits) and the last write would clobber every
 * prior one. One merged write avoids the trap.
 */
export function writeValueSourceEntries(
  graph: SceneGraphLike,
  nodeId: string,
  writes: readonly ValueSourceWrite[],
): void {
  if (writes.length === 0) return;
  const node = graph.getNode(nodeId);
  if (!node) return;

  for (const { target } of writes) {
    ensureCollectionReferenceId(graph, nodeId, target);
  }

  const existing = hasComponent(node, 'valueSources')
    ? node.components.valueSources.sources
    : {};
  const next: Record<string, ValueSource> = { ...existing };

  for (const { target, source, subField, modifier } of writes) {
    next[bindingTargetKey(target)] = {
      source,
      ...(subField !== undefined && { subField }),
      ...(modifier !== undefined && { modifier }),
    };
  }

  graph.updateComponent(nodeId, 'valueSources', { sources: next });
}

/**
 * Remove a value-source entry by its key. Drops the `valueSources` component
 * entirely when no sources remain. A collection item keeps its `referenceId`:
 * it is the item's identity, not a marker of being bound.
 *
 * Single-entry convenience wrapper around `clearValueSourceEntries`.
 */
export function clearValueSourceEntry(
  graph: SceneGraphLike,
  nodeId: string,
  targetKey: string,
): void {
  clearValueSourceEntries(graph, nodeId, [targetKey]);
}

/**
 * Batched version. Reads the authoritative live node so independent clears
 * inside one outer transaction compose instead of rebuilding from the stale
 * pre-transaction shadow. Passing every known key at once still avoids repeated
 * decoding and writes.
 */
export function clearValueSourceEntries(
  graph: SceneGraphLike,
  nodeId: string,
  targetKeys: readonly string[],
): void {
  if (targetKeys.length === 0) return;
  const node = graph.getNodeLive(nodeId);
  if (!node || !hasComponent(node, 'valueSources')) return;

  const remove = new Set(targetKeys);
  const rest: Record<string, ValueSource> = {};
  for (const [key, value] of Object.entries(
    node.components.valueSources.sources,
  )) {
    if (!remove.has(key)) rest[key] = value;
  }

  if (Object.keys(rest).length === 0) {
    graph.removeComponent(nodeId, 'valueSources');
  } else {
    graph.updateComponent(nodeId, 'valueSources', { sources: rest });
  }
}

// --- internals ---

/**
 * Make the collection item a target addresses carry `target.itemKey` as its
 * `referenceId`, so the item and its entry key share identity — the identity
 * `writeResolvedValue` addresses the item by. Every item written today is
 * minted an id, so this only does work for a LEGACY row persisted without
 * one, whose first binding is also its first write (the compatibility path
 * `ensureCollectionItemId` exists for). No-op if the target addresses a
 * non-collection field, the node has no items in that collection, or an item
 * already carries the requested id.
 *
 * Strategy when no item carries the id yet:
 *
 *  1. If the target carries a positional `itemIndex` (the property-panel row's
 *     index) AND the item at that index is unstamped, stamp THAT item. Each row
 *     addresses its item with its own fabricated key, so without the index a
 *     node with several unstamped items would mis-target: the first-unstamped
 *     fallback below stamps `items[0]` regardless of which row was edited, and
 *     the subsequent write by that key then lands on the WRONG
 *     item. The index pins the stamp to the exact item being edited.
 *  2. Otherwise pick the first item that has no `referenceId` and stamp it —
 *     the correct behavior when there is a single unstamped item, or when the
 *     caller can't supply an index (token binding via the picker).
 * *
 * Exported so `writeResolvedValue` can self-heal a collection write whose
 * caller never stamped the id (the trivial plain-number `setValueSource`
 * path: a typed stroke width has no entry to hang identity off, yet must still
 * land on the item).
 */
export function ensureCollectionReferenceId(
  graph: Pick<
    SceneGraphLike,
    'getNode' | 'getCollectionItem' | 'ensureCollectionItemId'
  >,
  nodeId: string,
  target: BindingTarget,
): void {
  if (target.kind === 'fill' && target.range !== undefined) return;
  const loc = targetCollectionLocator(target);
  if (!loc) return;
  if (graph.getCollectionItem(nodeId, loc.collection, loc.itemKey)) return;

  const node = graph.getNode(nodeId);
  if (!node) return;

  const items = readCollection(node, loc.collection);
  if (!items || items.length === 0) return;
  if (items.some((item) => item.referenceId === loc.itemKey)) return;

  // Prefer the exact item the panel addressed (its positional index), when the
  // hint is present, in range, and that item is still unstamped.
  const hinted = loc.itemIndex;
  const idx =
    hinted !== undefined &&
    hinted >= 0 &&
    hinted < items.length &&
    !items[hinted]!.referenceId
      ? hinted
      : items.findIndex((item) => !item.referenceId);
  if (idx < 0) return;

  graph.ensureCollectionItemId(nodeId, loc.collection, idx, loc.itemKey);
}
