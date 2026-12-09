/**
 * Array-backed collection item helpers (fills / strokes / effects). Pure
 * functions over the nodes Y.Map: each operates on the `Y.Array<Y.Map>` under
 * the collection key, ordered by a per-item `sys:index` (CRDT-friendly — peers
 * editing distinct items merge cleanly). The mutating helpers run INSIDE the
 * caller's `transact(...)`; the reads go straight against the live CRDT so
 * they reflect writes queued earlier in the same transaction (before the
 * shadow rebuilt).
 *
 * ## Identity
 *
 * Every item is addressed by its `referenceId`, never by its sorted position.
 * A position is a property of ONE replica's view: replayed against another
 * replica that has concurrently inserted or removed a sibling, "item 1" is a
 * neighbour. The id is the item's own, so an edit lands on the item it was
 * made for wherever it is applied.
 *
 * Every row this module (or `writeArrayCollection`) writes carries one: an
 * item that arrives without an id — or with one already used by a sibling —
 * is given one. Inserting into, or replacing, an existing collection mints a
 * fresh process id (`mintCollectionItemId`); a NEW node's collections are
 * named by position (`fill-0`, …), so building the same node twice builds the
 * same document (see `CollectionIdMinting`). The id is then permanent; no
 * write may change or delete it.
 *
 * Rows persisted before ids were mandatory carry none. They are read exactly
 * as they were (the shadow does not invent an id), and are given one the first
 * time a write addresses them, through the one positional entry point that
 * remains: `ensureCollectionItemId` resolves a caller's VIEW position to an
 * id, in the same transaction as the write it precedes. A caller that already
 * holds an id for the row (an edit intent's handle, a binding key) stamps that
 * one; otherwise the id is derived from the row's own CRDT identity, so two
 * replicas that first touch the same legacy row concurrently stamp the SAME
 * value and nothing has to be reconciled.
 */

import * as Y from 'yjs';
import { generateId } from '@repo/shared';
import type { CollectionItem, CollectionKey } from './SceneGraphLike';
import { EFFECTS, FILLS, STROKES, SYS_INDEX } from './keys';
import {
  indexAfter,
  indexBetween,
  sortedArrayEntriesBySysIndex,
} from '../crdt/FractionalIndex';
import { deepClone } from '../utils/clone';
import { shallowEqual } from '../utils/equality';
import { decodeStrokeWeight } from './strokeWeightSchema';

/** The collection item field that carries its identity. */
export const COLLECTION_ITEM_ID = 'referenceId';

const COLLECTION_KEYS: Record<CollectionKey, string> = {
  fills: FILLS,
  strokes: STROKES,
  effects: EFFECTS,
};

function collectionArray(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: CollectionKey,
): Y.Array<Y.Map<unknown>> | undefined {
  return yNodes.get(nodeId)?.get(COLLECTION_KEYS[collection]) as
    | Y.Array<Y.Map<unknown>>
    | undefined;
}

function rowId(row: Y.Map<unknown>): string | undefined {
  const id = row.get(COLLECTION_ITEM_ID);
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

/**
 * A fresh item id, unique within any collection it is written into (the
 * writer re-mints on collision). Minted by the process's id generator — the
 * same one that names nodes — so it is collision-resistant across replicas in
 * production and deterministic under a test's injected generator.
 */
export function mintCollectionItemId(taken?: ReadonlySet<string>): string {
  let id = generateId();
  while (taken?.has(id)) id = generateId();
  return id;
}

/**
 * The id a legacy (unstamped) row is given when nobody names one: derived from
 * the row's own CRDT item identity, which every replica agrees on. Concurrent
 * first stamps of the same row therefore write the same value.
 */
function derivedLegacyItemId(row: Y.Map<unknown>): string {
  const item = row._item;
  return item === null
    ? mintCollectionItemId()
    : `y${item.id.client.toString(36)}.${item.id.clock.toString(36)}`;
}

function rowById(
  arr: Y.Array<Y.Map<unknown>> | undefined,
  itemId: string,
): { raw: number; row: Y.Map<unknown> } | undefined {
  if (!arr) return undefined;
  let raw = 0;
  for (const row of arr) {
    if (rowId(row) === itemId) return { raw, row };
    raw++;
  }
  return undefined;
}

/** The id an item carries itself, if it carries a usable one. */
function ownItemId(item: object): string | undefined {
  const id = (item as { readonly referenceId?: unknown }).referenceId;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

/** Write `item`'s values (minus any stored id) into a fresh row under `id`. */
function populateCollectionRow(
  row: Y.Map<unknown>,
  item: object,
  sysIndex: string,
  id: string,
): void {
  for (const [k, v] of Object.entries(item)) {
    if (k === COLLECTION_ITEM_ID || k === SYS_INDEX) continue;
    row.set(k, deepClone(v));
  }
  row.set(SYS_INDEX, sysIndex);
  row.set(COLLECTION_ITEM_ID, id);
}

/** Every id currently carried by a row of `arr`. */
function takenIds(arr: Y.Array<Y.Map<unknown>>): Set<string> {
  const taken = new Set<string>();
  for (const row of arr) {
    const id = rowId(row);
    if (id !== undefined) taken.add(id);
  }
  return taken;
}

/**
 * Decode ONE collection item (fill / stroke / effect) by its `referenceId`,
 * reading the live Y.Map CRDT directly instead of the POJO shadow — so it
 * reflects writes already queued in the SAME Yjs transaction. Strokes decode
 * their `weight` through the canonical `decodeStrokeWeight` — the SAME
 * fail-closed gate the shadow rebuild runs. Returns `undefined` when no item
 * carries that id.
 */
export function readCollectionItem<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  itemId: string,
): CollectionItem<K> | undefined {
  const found = rowById(collectionArray(yNodes, nodeId, collection), itemId);
  if (!found) return undefined;
  const raw = found.row.toJSON() as Record<string, unknown>;
  delete raw[SYS_INDEX];
  if (collection === 'strokes') raw.weight = decodeStrokeWeight(raw.weight);
  return raw as unknown as CollectionItem<K>;
}

/**
 * The id of the item at sort-order `index` in the live CRDT: a string for a
 * stamped row, `null` for a legacy unstamped row, `undefined` when there is
 * no item there. A pure read — no stamping.
 */
export function collectionItemIdAt<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  index: number,
): string | null | undefined {
  const arr = collectionArray(yNodes, nodeId, collection);
  if (!arr) return undefined;
  const row = sortedArrayEntriesBySysIndex(arr)[index]?.[1];
  if (!row) return undefined;
  return rowId(row) ?? null;
}

/**
 * Resolve the item a caller sees at sort-order `index` to its id, reading the
 * live CRDT. A stamped row answers its own id. An unstamped (legacy) row is
 * stamped first — with `preferredId` when given and not already taken by a
 * sibling, otherwise with an id derived from the row's CRDT identity.
 * Returns `undefined` when there is no item at `index`.
 *
 * This is the ONLY positional entry point into a collection, and it exists for
 * the moment a view position becomes an intent: callers translate once, then
 * address the item by the id they get back.
 */
export function ensureCollectionItemId<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  index: number,
  preferredId?: string,
): string | undefined {
  const arr = collectionArray(yNodes, nodeId, collection);
  if (!arr) return undefined;
  const row = sortedArrayEntriesBySysIndex(arr)[index]?.[1];
  if (!row) return undefined;
  const existing = rowId(row);
  if (existing !== undefined) return existing;
  const taken = takenIds(arr);
  const id =
    preferredId !== undefined &&
    preferredId.length > 0 &&
    !taken.has(preferredId)
      ? preferredId
      : derivedLegacyItemId(row);
  row.set(COLLECTION_ITEM_ID, id);
  return id;
}

/**
 * Insert a new item at sort-order `index` (appended when omitted) and return
 * the id it was stored under: its own `referenceId` when it carries one no
 * sibling uses, otherwise a freshly minted one. `undefined` when the node does
 * not exist.
 */
export function insertCollectionItem<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  item: CollectionItem<K>,
  index?: number,
): string | undefined {
  const yNode = yNodes.get(nodeId);
  if (!yNode) return undefined;
  const yKey = COLLECTION_KEYS[collection];
  let arr = yNode.get(yKey) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) {
    arr = new Y.Array<Y.Map<unknown>>();
    yNode.set(yKey, arr);
  }
  const sorted = sortedArrayEntriesBySysIndex(arr);
  const insertAt =
    index === undefined
      ? sorted.length
      : Math.max(0, Math.min(index, sorted.length));
  const prev =
    insertAt > 0
      ? (sorted[insertAt - 1]![1].get(SYS_INDEX) as string | undefined)
      : null;
  const next =
    insertAt < sorted.length
      ? (sorted[insertAt]![1].get(SYS_INDEX) as string | undefined)
      : null;
  const ym = new Y.Map<unknown>();
  const taken = takenIds(arr);
  const own = ownItemId(item as object);
  const id =
    own !== undefined && !taken.has(own) ? own : mintCollectionItemId(taken);
  populateCollectionRow(
    ym,
    item as object,
    indexBetween(prev ?? null, next ?? null),
    id,
  );
  arr.push([ym]);
  return id;
}

/**
 * Patch the item `itemId`. `undefined` values are skipped (omit-this-key
 * semantics — see `clearCollectionItemField`). The id itself is immutable: a
 * `referenceId` in the patch is ignored. No-op when no item carries the id.
 * Returns whether any field was written.
 */
export function updateCollectionItem<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  itemId: string,
  partial: Partial<CollectionItem<K>>,
): boolean {
  const found = rowById(collectionArray(yNodes, nodeId, collection), itemId);
  if (!found) return false;
  let wrote = false;
  for (const [k, v] of Object.entries(partial as Record<string, unknown>)) {
    if (v === undefined || k === COLLECTION_ITEM_ID || k === SYS_INDEX)
      continue;
    if (!shallowEqual(found.row.get(k), v)) {
      found.row.set(k, deepClone(v) as unknown);
      wrote = true;
    }
  }
  return wrote;
}

/** Remove the item `itemId`. No-op (false) when no item carries the id. */
export function removeCollectionItem<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  itemId: string,
): boolean {
  const arr = collectionArray(yNodes, nodeId, collection);
  const found = rowById(arr, itemId);
  if (!arr || !found) return false;
  arr.delete(found.raw, 1);
  return true;
}

/**
 * Delete a single field from the item `itemId`. Use this when an optional
 * field should physically disappear from the Y.Map (vs. `updateCollectionItem`
 * which skips undefined values to preserve omit-this-key semantics). The id is
 * not a clearable field.
 */
export function clearCollectionItemField<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  itemId: string,
  field: keyof CollectionItem<K> & string,
): boolean {
  if (field === COLLECTION_ITEM_ID) return false;
  const found = rowById(collectionArray(yNodes, nodeId, collection), itemId);
  if (!found || !found.row.has(field)) return false;
  found.row.delete(field);
  return true;
}

export function replaceCollectionItems<K extends CollectionKey>(
  yNodes: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  collection: K,
  items: readonly CollectionItem<K>[],
): boolean {
  const yNode = yNodes.get(nodeId);
  if (!yNode) return false;
  writeArrayCollection(yNode, COLLECTION_KEYS[collection], items, 'unique');
  return true;
}

/**
 * How `writeArrayCollection` names an item that arrives without an id.
 *
 * - `'ordinal'` — `<kind>-<n>`, the smallest number no item of this list uses.
 *   A function of the list alone, so building the same node twice builds the
 *   same document (deterministic generators, snapshots, fixtures rely on it).
 *   Sound only where ONE writer creates the whole array: a new node's
 *   collections, which nobody else can be writing into yet. The ids need only
 *   be unique within the collection.
 * - `'unique'` — a fresh process id (`mintCollectionItemId`), for a replace of
 *   an existing collection, so an id-less newcomer never inherits the identity
 *   (and the bindings) of the item that used to sit at its position.
 */
export type CollectionIdMinting = 'ordinal' | 'unique';

const ORDINAL_PREFIX: Readonly<Record<string, string>> = {
  [FILLS]: 'fill',
  [STROKES]: 'stroke',
  [EFFECTS]: 'effect',
};

/**
 * Write a complete ordered collection as a fresh `Y.Array` under `key`. Every
 * item keeps its own id unless an earlier item in the list already claimed it;
 * the rest are named per `minting`. Pushes without reading, so it is safe on a
 * detached `yNode` (node creation writes collections before attaching).
 */
export function writeArrayCollection<T extends object>(
  yNode: Y.Map<unknown>,
  key: string,
  items: ReadonlyArray<T>,
  minting: CollectionIdMinting,
): void {
  const arr = new Y.Array<Y.Map<unknown>>();
  yNode.set(key, arr);
  // Claim every item's own id first, so a minted name can never take an id a
  // LATER item in the list carries itself.
  const taken = new Set<string>();
  const ids = items.map((item) => {
    const own = ownItemId(item);
    if (own === undefined || taken.has(own)) return undefined;
    taken.add(own);
    return own;
  });
  const prefix = ORDINAL_PREFIX[key] ?? key;
  let ordinal = 0;
  const mint = (): string => {
    if (minting === 'unique') {
      const id = mintCollectionItemId(taken);
      taken.add(id);
      return id;
    }
    while (taken.has(`${prefix}-${ordinal}`)) ordinal++;
    const id = `${prefix}-${ordinal}`;
    taken.add(id);
    return id;
  };
  const yMaps: Y.Map<unknown>[] = [];
  let prev: string | null = null;
  items.forEach((item, index) => {
    const ym = new Y.Map<unknown>();
    const idx = indexAfter(prev);
    populateCollectionRow(ym, item, idx, ids[index] ?? mint());
    prev = idx;
    yMaps.push(ym);
  });
  if (yMaps.length) arr.push(yMaps);
}
