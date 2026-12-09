/**
 * The sibling order a `reorder` op produces from the `current` list: `order`'s ids that are
 * actually present (first occurrence only), then every present id `order` left out, in its
 * current relative order. Shared by the pure model applier and the Yjs writer so both
 * resolve an op to the same list.
 */
export function reorderedSiblings(
  current: readonly string[],
  order: readonly string[],
): string[] {
  const present = new Set(current);
  const kept: string[] = [];
  const placed = new Set<string>();
  for (const id of order) {
    if (present.has(id) && !placed.has(id)) {
      placed.add(id);
      kept.push(id);
    }
  }
  for (const id of current) if (!placed.has(id)) kept.push(id);
  return kept;
}

/**
 * The largest set of ids that can stay where they are while `current` is turned into
 * `target` (a permutation of it): the longest increasing subsequence of the ids' current
 * positions, read in target order. Every other id must move — and moving only those is the
 * fewest moves any reorder can make. O(n log n).
 */
export function unmovedIds(
  current: readonly string[],
  target: readonly string[],
): Set<string> {
  const position = new Map(current.map((id, index) => [id, index] as const));
  const sequence = target.map((id) => position.get(id) ?? -1);
  // tails[k] = index (into `sequence`) of the smallest tail of an increasing run of length k+1.
  const tails: number[] = [];
  const previous = new Array<number>(sequence.length).fill(-1);
  for (let i = 0; i < sequence.length; i += 1) {
    const value = sequence[i]!;
    if (value < 0) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sequence[tails[mid]!]! < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const keep = new Set<string>();
  for (
    let i = tails.length === 0 ? -1 : tails[tails.length - 1]!;
    i !== -1;
    i = previous[i]!
  )
    keep.add(target[i]!);
  return keep;
}
