/**
 * Behavior storage — each entry of the `behavior` component is one
 * independently mergeable top-level Y.Map key (`behavior:row:<id>`, the entry
 * without its `id`) plus a fractional order key (`behavior:order:<id>`), so
 * peers editing, adding or moving different entries concurrently keep every
 * change. Rows are untrusted on read: each one is re-validated through
 * `validateBehaviorEntry` and dropped when it fails.
 *
 * Why not `writeKeyedRows` (keyedRows.ts): that helper invents synthetic row
 * ids and stores numeric positional orders, so two peers appending at once
 * both write order `n`, and any reorder rewrites every order key. Behavior
 * entries carry their own stable ids, and fractional order keys let a move or
 * an append touch only the keys of the entries it actually moved.
 *
 * Every write validates and plans completely (entries, keys, new order keys)
 * before its first Yjs write, so a refused call leaves the node untouched.
 * Only canonically encoded keys (`behaviorRowKey(id)` / `behaviorOrderKey(id)`)
 * are read; anything else under the prefixes is a stray that writes remove.
 * The per-node entry cap (`MAX_BEHAVIOR_ENTRIES_PER_NODE`) is enforced by the
 * component writer (A4), not here.
 */

import type * as Y from 'yjs';
import { canonicalJsonStringify } from '@repo/shared';
import { validateBehaviorEntry, type BehaviorEntry } from '../nodes/behavior';
import {
  compareIndices,
  indexBetween,
  indicesBetween,
} from '../crdt/FractionalIndex';
import { deletePrefixed } from './keyedRows';
import {
  BEHAVIOR_ORDER_PREFIX,
  BEHAVIOR_PRESENT,
  BEHAVIOR_ROW_PREFIX,
  behaviorOrderKey,
  behaviorRowKey,
} from './keys';

type BehaviorRow = Omit<BehaviorEntry, 'id'>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function decodeId(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

interface PreparedEntry {
  readonly entry: BehaviorEntry;
  readonly rowKey: string;
  readonly orderKey: string;
}

/**
 * Validate the whole list and compute every key before any write; returns
 * fresh, closed copies. An id that cannot be URI-encoded (a lone surrogate)
 * is refused here rather than mid-write.
 */
function prepareEntries(entries: readonly BehaviorEntry[]): PreparedEntry[] {
  const seen = new Set<string>();
  return entries.map((candidate) => {
    const entry = validateBehaviorEntry(candidate);
    if (entry === null) {
      const id =
        isPlainObject(candidate) && typeof candidate.id === 'string'
          ? candidate.id
          : '?';
      throw new Error(`behavior: invalid entry "${id}"`);
    }
    if (seen.has(entry.id))
      throw new Error(`behavior: duplicate entry id "${entry.id}"`);
    seen.add(entry.id);
    let rowKey: string;
    let orderKey: string;
    try {
      rowKey = behaviorRowKey(entry.id);
      orderKey = behaviorOrderKey(entry.id);
    } catch {
      throw new Error(`behavior: invalid entry id "${entry.id}"`);
    }
    return { entry, rowKey, orderKey };
  });
}

/** A stored order string is usable only if it is a valid fractional index that can be extended both ways. */
function usableOrder(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    indexBetween(value, null);
    indexBetween(null, value);
    return value;
  } catch {
    return undefined;
  }
}

/** The id a key stores under `prefix`, or null when the key is not canonically encoded. */
function canonicalId(
  key: string,
  prefix: string,
  keyOf: (id: string) => string,
): string | null {
  const id = decodeId(key.slice(prefix.length));
  if (id === null) return null;
  try {
    return keyOf(id) === key ? id : null;
  } catch {
    return null;
  }
}

function rowOf(entry: BehaviorEntry): BehaviorRow {
  const { id: _id, ...row } = entry;
  return row;
}

function sameRow(stored: unknown, next: BehaviorRow): boolean {
  if (!isPlainObject(stored)) return false;
  try {
    return canonicalJsonStringify(stored) === canonicalJsonStringify(next);
  } catch {
    return false;
  }
}

/** Keys under the behavior prefixes that must go: undesired ids and non-canonical strays. */
function staleKeys(
  yNode: Y.Map<unknown>,
  desiredIds: ReadonlySet<string>,
): string[] {
  const stale: string[] = [];
  for (const key of yNode.keys()) {
    let id: string | null;
    if (key.startsWith(BEHAVIOR_ROW_PREFIX))
      id = canonicalId(key, BEHAVIOR_ROW_PREFIX, behaviorRowKey);
    else if (key.startsWith(BEHAVIOR_ORDER_PREFIX))
      id = canonicalId(key, BEHAVIOR_ORDER_PREFIX, behaviorOrderKey);
    else continue;
    if (id === null || !desiredIds.has(id)) stale.push(key);
  }
  return stale;
}

/** Initial detached-shell writer: no reads from the unattached Y.Map. */
export function writeInitialBehaviorRows(
  yNode: Y.Map<unknown>,
  entries: readonly BehaviorEntry[],
): void {
  const prepared = prepareEntries(entries);
  if (prepared.length === 0) return;
  const orders = indicesBetween(null, null, prepared.length);
  prepared.forEach(({ entry, rowKey, orderKey }, i) => {
    yNode.set(rowKey, rowOf(entry));
    yNode.set(orderKey, orders[i]!);
  });
  yNode.set(BEHAVIOR_PRESENT, true);
}

/**
 * Diff `entries` onto an attached node with the fewest writes: a row is set
 * only when its content changed, and only the order keys of entries that left
 * the longest already-ordered run are rewritten. An empty list removes the
 * component entirely.
 */
export function writeBehaviorRows(
  yNode: Y.Map<unknown>,
  entries: readonly BehaviorEntry[],
): void {
  const prepared = prepareEntries(entries);
  if (prepared.length === 0) {
    clearBehaviorRows(yNode);
    return;
  }

  // Plan everything that can throw before the first write.
  const current = prepared.map(({ orderKey }) =>
    usableOrder(yNode.get(orderKey)),
  );
  const nextOrders = planOrders(current);
  const stale = staleKeys(
    yNode,
    new Set(prepared.map(({ entry }) => entry.id)),
  );

  for (const key of stale) yNode.delete(key);
  for (const { entry, rowKey } of prepared) {
    const row = rowOf(entry);
    if (!sameRow(yNode.get(rowKey), row)) yNode.set(rowKey, row);
  }
  if (yNode.get(BEHAVIOR_PRESENT) !== true) yNode.set(BEHAVIOR_PRESENT, true);
  nextOrders.forEach((order, i) => {
    if (order !== undefined) yNode.set(prepared[i]!.orderKey, order);
  });
}

/**
 * New order keys for the desired list: positions in the longest already
 * increasing run keep their key (`undefined` in the result); every other
 * position gets a key between its neighbours.
 */
function planOrders(
  current: readonly (string | undefined)[],
): Array<string | undefined> {
  const keep = longestIncreasingRun(current);
  const out: Array<string | undefined> = [];
  let prev: string | null = null;
  current.forEach((existing, i) => {
    if (keep.has(i)) {
      prev = existing!;
      out.push(undefined);
      return;
    }
    let next: string | null = null;
    for (let j = i + 1; j < current.length; j++) {
      if (keep.has(j)) {
        next = current[j]!;
        break;
      }
    }
    const order = indexBetween(prev, next);
    out.push(order);
    prev = order;
  });
  return out;
}

/** Positions of a longest strictly increasing subsequence; missing keys never join it. */
function longestIncreasingRun(
  keys: readonly (string | undefined)[],
): Set<number> {
  const length: number[] = [];
  const parent: number[] = [];
  let best = -1;
  keys.forEach((key, i) => {
    length[i] = 0;
    parent[i] = -1;
    if (key === undefined) return;
    length[i] = 1;
    for (let j = 0; j < i; j++) {
      const before = keys[j];
      if (before !== undefined && before < key && length[j]! + 1 > length[i]!) {
        length[i] = length[j]! + 1;
        parent[i] = j;
      }
    }
    if (best === -1 || length[i]! > length[best]!) best = i;
  });
  const keep = new Set<number>();
  for (let i = best; i !== -1; i = parent[i]!) keep.add(i);
  return keep;
}

/** Every valid stored entry, ordered by its order key (missing last), then id. */
export function readBehaviorRows(yNode: Y.Map<unknown>): BehaviorEntry[] {
  const rows: Array<{ entry: BehaviorEntry; order: string | undefined }> = [];
  for (const [key, value] of yNode) {
    if (!key.startsWith(BEHAVIOR_ROW_PREFIX) || !isPlainObject(value)) continue;
    const id = canonicalId(key, BEHAVIOR_ROW_PREFIX, behaviorRowKey);
    if (id === null) continue;
    // The key owns the id; a stray `id` inside the row never overrides it.
    const entry = validateBehaviorEntry({ ...value, id });
    if (entry === null) continue;
    // Read stays a plain string compare (deterministic, cannot throw); the next
    // write re-keys any order string that is not a usable fractional index.
    const order = yNode.get(behaviorOrderKey(id));
    rows.push({ entry, order: typeof order === 'string' ? order : undefined });
  }
  rows.sort(
    (x, y) =>
      compareIndices(x.order, y.order) ||
      (x.entry.id < y.entry.id ? -1 : x.entry.id > y.entry.id ? 1 : 0),
  );
  return rows.map((row) => row.entry);
}

export function clearBehaviorRows(yNode: Y.Map<unknown>): void {
  yNode.delete(BEHAVIOR_PRESENT);
  deletePrefixed(yNode, BEHAVIOR_ROW_PREFIX);
  deletePrefixed(yNode, BEHAVIOR_ORDER_PREFIX);
}
