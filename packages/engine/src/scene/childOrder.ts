/**
 * Sibling order: children sort by `(fractional index, id)`. A child without a
 * stored index carries `''` and sorts after every indexed sibling, so a
 * malformed node never jumps ahead of well-placed ones.
 *
 * One comparator and one incremental merge, shared by the committed child
 * index (`NodeIndex`) and the open-transaction overlay (`SceneGraph`), so a
 * child list is re-derived from its previous order instead of re-sorted.
 */

import { compareIndices } from '../crdt/FractionalIndex';

export interface ChildOrderEntry {
  readonly id: string;
  readonly index: string;
}

export function compareChildEntries(
  a: ChildOrderEntry,
  b: ChildOrderEntry,
): number {
  const order = compareIndices(a.index || undefined, b.index || undefined);
  if (order !== 0) return order;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortChildEntries<T extends ChildOrderEntry>(entries: T[]): T[] {
  return entries.sort(compareChildEntries);
}

/** The first position at or after `from` in sorted `list` where `entry` belongs. */
export function childEntryInsertionIndex(
  list: readonly ChildOrderEntry[],
  entry: ChildOrderEntry,
  from = 0,
): number {
  let lo = from;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compareChildEntries(list[mid]!, entry) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Insert `entry` into sorted `list`, keeping it sorted. */
export function insertChildEntry<T extends ChildOrderEntry>(
  list: T[],
  entry: T,
): void {
  list.splice(childEntryInsertionIndex(list, entry), 0, entry);
}

/**
 * `base` (sorted) without `removed`, plus `additions` (any order). Unchanged
 * entries are never compared with each other: each addition is placed by a
 * binary search over what remains, so a change of k children among c costs
 * O(k log k + k log c) comparisons and one O(c) copy. Returns `base` itself
 * when nothing changes.
 */
export function mergeChildEntries<T extends ChildOrderEntry>(
  base: readonly T[],
  removed: ReadonlySet<string>,
  additions: T[],
): readonly T[] {
  let kept: readonly T[] = base;
  if (removed.size > 0) {
    const filtered = base.filter((entry) => !removed.has(entry.id));
    if (filtered.length !== base.length) kept = filtered;
  }
  if (additions.length === 0) return kept;
  sortChildEntries(additions);
  const out: T[] = [];
  let from = 0;
  for (const addition of additions) {
    const lo = childEntryInsertionIndex(kept, addition, from);
    for (let i = from; i < lo; i++) out.push(kept[i]!);
    out.push(addition);
    from = lo;
  }
  for (let i = from; i < kept.length; i++) out.push(kept[i]!);
  return out;
}
