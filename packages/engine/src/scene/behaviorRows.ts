/**
 * Behavior storage — each entry of the `behavior` component is one
 * independently mergeable top-level Y.Map key (`behavior:row:<id>`, the entry
 * without its `id`) plus a fractional order key (`behavior:order:<id>`), so
 * peers editing, adding or moving different entries concurrently keep every
 * change. Rows are untrusted on read: each one is re-validated through
 * `validateBehaviorEntry` and dropped when it fails.
 */

import type * as Y from 'yjs';
import { canonicalJsonStringify } from '@repo/shared';
import { validateBehaviorEntry, type BehaviorEntry } from '../nodes/behavior';
import { compareIndices, indexBetween, indicesBetween } from '../crdt/FractionalIndex';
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
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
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

/** Validate the whole list before any write; returns fresh, closed copies. */
function prepareEntries(entries: readonly BehaviorEntry[]): BehaviorEntry[] {
  const seen = new Set<string>();
  return entries.map((candidate) => {
    const entry = validateBehaviorEntry(candidate);
    if (entry === null) {
      const id = isPlainObject(candidate) && typeof candidate.id === 'string' ? candidate.id : '?';
      throw new Error(`behavior: invalid entry "${id}"`);
    }
    if (seen.has(entry.id)) throw new Error(`behavior: duplicate entry id "${entry.id}"`);
    seen.add(entry.id);
    return entry;
  });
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

/** Ids of every row or order key present, including malformed ones. */
function storedIds(yNode: Y.Map<unknown>): Set<string> {
  const ids = new Set<string>();
  for (const key of yNode.keys()) {
    const prefix = key.startsWith(BEHAVIOR_ROW_PREFIX)
      ? BEHAVIOR_ROW_PREFIX
      : key.startsWith(BEHAVIOR_ORDER_PREFIX)
        ? BEHAVIOR_ORDER_PREFIX
        : null;
    if (prefix === null) continue;
    const id = decodeId(key.slice(prefix.length));
    if (id !== null) ids.add(id);
  }
  return ids;
}

/** Initial detached-shell writer: no reads from the unattached Y.Map. */
export function writeInitialBehaviorRows(
  yNode: Y.Map<unknown>,
  entries: readonly BehaviorEntry[],
): void {
  const prepared = prepareEntries(entries);
  if (prepared.length === 0) return;
  const orders = indicesBetween(null, null, prepared.length);
  prepared.forEach((entry, i) => {
    yNode.set(behaviorRowKey(entry.id), rowOf(entry));
    yNode.set(behaviorOrderKey(entry.id), orders[i]!);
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

  const desiredIds = new Set(prepared.map((entry) => entry.id));
  for (const id of storedIds(yNode)) {
    if (desiredIds.has(id)) continue;
    yNode.delete(behaviorRowKey(id));
    yNode.delete(behaviorOrderKey(id));
  }

  for (const entry of prepared) {
    const key = behaviorRowKey(entry.id);
    const row = rowOf(entry);
    if (!sameRow(yNode.get(key), row)) yNode.set(key, row);
  }
  if (yNode.get(BEHAVIOR_PRESENT) !== true) yNode.set(BEHAVIOR_PRESENT, true);

  const current = prepared.map((entry) => {
    const order = yNode.get(behaviorOrderKey(entry.id));
    return typeof order === 'string' ? order : undefined;
  });
  const keep = longestIncreasingRun(current);
  let prev: string | null = null;
  prepared.forEach((entry, i) => {
    if (keep.has(i)) {
      prev = current[i]!;
      return;
    }
    let next: string | null = null;
    for (let j = i + 1; j < prepared.length; j++) {
      if (keep.has(j)) {
        next = current[j]!;
        break;
      }
    }
    const order = indexBetween(prev, next);
    yNode.set(behaviorOrderKey(entry.id), order);
    prev = order;
  });
}

/** Positions of a longest strictly increasing subsequence; missing keys never join it. */
function longestIncreasingRun(keys: readonly (string | undefined)[]): Set<number> {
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
    const id = decodeId(key.slice(BEHAVIOR_ROW_PREFIX.length));
    if (id === null) continue;
    // The key owns the id; a stray `id` inside the row never overrides it.
    const entry = validateBehaviorEntry({ ...value, id });
    if (entry === null) continue;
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
