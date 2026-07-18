/**
 * Array-backed collection item helpers (fills / strokes / effects). Pure
 * functions over the nodes Y.Map: each operates on the `Y.Array<Y.Map>` under
 * the collection key, ordered by a per-item `sys:index` (CRDT-friendly — peers
 * editing distinct items merge cleanly). The mutating helpers run INSIDE the
 * caller's `transact(...)`; the reads (`findCollectionItemIndex` /
 * `readCollectionItem`) go straight against the live CRDT so they reflect
 * writes queued earlier in the same transaction (before the shadow rebuilt).
 */

import * as Y from 'yjs';
import type { CollectionItem, CollectionKey } from './SceneGraphLike';
import { EFFECTS, FILLS, STROKES, SYS_INDEX } from './keys';
import { indexBetween, sortedArrayEntriesBySysIndex } from '../crdt/FractionalIndex';
import { deepClone } from '../utils/clone';
import { shallowEqual } from '../utils/equality';
import { decodeStrokeWeight } from './strokeWeightSchema';
import { writeArrayCollection } from './nodeWrites';

const COLLECTION_KEYS: Record<CollectionKey, string> = {
  fills: FILLS,
  strokes: STROKES,
  effects: EFFECTS,
};

export function collectionItemYMapAt(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: CollectionKey,
  index: number,
): Y.Map<unknown> | undefined {
  const yNode = yNodes.get(nodeId);
  if (!yNode) return undefined;
  const arr = yNode.get(COLLECTION_KEYS[collection]) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  const sorted = sortedArrayEntriesBySysIndex(arr);
  return sorted[index]?.[1];
}

/**
 * Find a collection item's sort-order index by its `referenceId`. Reads
 * directly from the Y.Map CRDT state (not the POJO shadow), so it sees
 * writes queued in the current Yjs transaction. Use this inside a
 * transaction where the shadow hasn't rebuilt yet.
 */
export function findCollectionItemIndex<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  itemKey: string,
): number {
  const yNode = yNodes.get(nodeId);
  if (!yNode) return -1;
  const arr = yNode.get(COLLECTION_KEYS[collection]) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return -1;
  const sorted = sortedArrayEntriesBySysIndex(arr);
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i]![1].get('referenceId') === itemKey) return i;
  }
  return -1;
}

/**
 * Decode ONE collection item (fill / stroke / effect) at its sort-order
 * `index`, reading the live Y.Map CRDT directly instead of the POJO shadow —
 * so it reflects writes already queued in the SAME Yjs transaction (where the
 * shadow hasn't rebuilt yet). This is the read companion to
 * `updateCollectionItem`: a caller that patches an item and then re-reads it
 * within one `batchUpdate` sees its own write compose. Strokes decode their
 * `weight` through the canonical `decodeStrokeWeight` — the SAME fail-closed
 * gate the shadow rebuild runs — so a corrupt weight throws rather than
 * leaking. Returns `undefined` when the collection or index is absent.
 */
export function readCollectionItem<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  index: number,
): CollectionItem<K> | undefined {
  const ym = collectionItemYMapAt(yNodes, nodeId, collection, index);
  if (!ym) return undefined;
  const raw = ym.toJSON() as Record<string, unknown>;
  delete raw[SYS_INDEX];
  // Fail-closed weight decode, mirroring `readStrokes` in shadow.ts — the ONE
  // canonical `decodeStrokeWeight` gate, so this live read and the shadow
  // rebuild normalize a stroke identically.
  if (collection === 'strokes') raw.weight = decodeStrokeWeight(raw.weight);
  return raw as unknown as CollectionItem<K>;
}

export function insertCollectionItem<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  item: CollectionItem<K>,
  index?: number,
): void {
  const yNode = yNodes.get(nodeId);
  if (!yNode) return;
  const yKey = COLLECTION_KEYS[collection];
  let arr = yNode.get(yKey) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) {
    arr = new Y.Array<Y.Map<unknown>>();
    yNode.set(yKey, arr);
  }
  const sorted = sortedArrayEntriesBySysIndex(arr);
  const insertAt = index === undefined ? sorted.length : Math.max(0, Math.min(index, sorted.length));
  const prev = insertAt > 0 ? (sorted[insertAt - 1]![1].get(SYS_INDEX) as string | undefined) : null;
  const next = insertAt < sorted.length ? (sorted[insertAt]![1].get(SYS_INDEX) as string | undefined) : null;
  const sysIndex = indexBetween(prev ?? null, next ?? null);
  const ym = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(item as unknown as Record<string, unknown>)) ym.set(k, deepClone(v));
  ym.set(SYS_INDEX, sysIndex);
  arr.push([ym]);
}

export function updateCollectionItem<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  index: number,
  partial: Partial<CollectionItem<K>>,
): void {
  const ym = collectionItemYMapAt(yNodes, nodeId, collection, index);
  if (!ym) return;
  for (const [k, v] of Object.entries(partial as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (!shallowEqual(ym.get(k), v)) ym.set(k, deepClone(v) as unknown);
  }
}

export function removeCollectionItem<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  index: number,
): void {
  const yNode = yNodes.get(nodeId);
  if (!yNode) return;
  const yKey = COLLECTION_KEYS[collection];
  const arr = yNode.get(yKey) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return;
  const sorted = sortedArrayEntriesBySysIndex(arr);
  if (index < 0 || index >= sorted.length) return;
  const target = sorted[index]![1];
  // `sortedEntriesBySysIndex` returns raw Y.Array positions as the key;
  // use that to delete the matching entry directly.
  const rawIdx = sorted[index]![0];
  arr.delete(rawIdx, 1);
  void target;
}

/**
 * Delete a single field from a collection item. Use this when an optional
 * field should physically disappear from the Y.Map (vs. `updateCollectionItem`
 * which skips undefined values to preserve omit-this-key semantics).
 */
export function clearCollectionItemField<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  index: number,
  field: keyof CollectionItem<K> & string,
): void {
  const ym = collectionItemYMapAt(yNodes, nodeId, collection, index);
  if (!ym || !ym.has(field)) return;
  ym.delete(field);
}

export function replaceCollectionItems<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  items: readonly CollectionItem<K>[],
): void {
  const yNode = yNodes.get(nodeId);
  if (!yNode) return;
  writeArrayCollection(yNode, COLLECTION_KEYS[collection], items);
}
