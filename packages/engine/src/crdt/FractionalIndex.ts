import {
  generateKeyBetween,
  generateNKeysBetween,
} from 'jittered-fractional-indexing';
import type * as Y from 'yjs';
import { SYS_INDEX } from '../scene/keys';

/**
 * Fractional-index helpers used wherever siblings need a reorder-safe order:
 * scene-graph children, page tab order, fills/strokes/effects/points entries,
 * subpaths, token sets, workspace-index entries.
 *
 * Spec §9. Uses jittered keys so concurrent inserts between identical
 * neighbors almost never collide; read-side sort falls back to `(index, id)`
 * tuple for the residual case.
 */

export function indexAfter(prev: string | null): string {
  return generateKeyBetween(prev, null);
}

export function indexBefore(next: string | null): string {
  return generateKeyBetween(null, next);
}

export function indexBetween(prev: string | null, next: string | null): string {
  return generateKeyBetween(prev, next);
}

export function indicesBetween(
  prev: string | null,
  next: string | null,
  count: number,
): string[] {
  return generateNKeysBetween(prev, next, count);
}

/** Parent-local positions can be reused when a new container is co-created.
 * Validate through the same key generator, without asking for random jitter.
 * Collisions or malformed legacy keys fall back to ordinary fresh allocation. */
export function sortedReusableIndices(
  indices: readonly (string | undefined)[],
): string[] | null {
  const sorted: string[] = [];
  try {
    for (const index of indices) {
      if (typeof index !== 'string' || !/^[A-Za-z][A-Za-z0-9]+$/.test(index))
        return null;
      generateKeyBetween(index, null, { jitterBits: 0 });
      sorted.push(index);
    }
  } catch {
    return null;
  }
  sorted.sort(compareIndices);
  return sorted.some((index, i) => i > 0 && index === sorted[i - 1])
    ? null
    : sorted;
}

/**
 * Compare two index strings for sort order. `null` / `undefined` entries
 * sort last — helpful for rebuilding arrays while a value is being moved.
 */
export function compareIndices(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Sort the positions of a `Y.Array<Y.Map>` by their `sys:index` field,
 * returning `[rawArrayIndex, yMap]` tuples in fractional-index order.
 * The raw array index is preserved so callers can target the right slot
 * for `Y.Array.delete(i)` operations after resolving a logical position.
 * Used by fills / strokes / effects collection updates.
 */
export function sortedArrayEntriesBySysIndex<V extends Y.Map<unknown>>(
  yArray: Y.Array<V>,
): Array<[number, V]> {
  const entries: Array<[number, V]> = [];
  for (let i = 0; i < yArray.length; i++) entries.push([i, yArray.get(i) as V]);
  entries.sort((a, b) => {
    const ai = (a[1].get(SYS_INDEX) as string | undefined) ?? '';
    const bi = (b[1].get(SYS_INDEX) as string | undefined) ?? '';
    if (ai < bi) return -1;
    if (ai > bi) return 1;
    return a[0] - b[0];
  });
  return entries;
}

/**
 * Sort the entries of a `Y.Map` whose values carry a `sys:index` field,
 * returning `[id, yMap]` tuples in fractional-index order with `(index, id)`
 * tiebreak. Used by sibling orderings (sets, pages, workspace-index entries).
 */
export function sortedEntriesBySysIndex<V extends Y.Map<unknown>>(
  yMap: Y.Map<V>,
): Array<[string, V]> {
  const entries = [...yMap] as Array<[string, V]>;
  entries.sort((a, b) => {
    const ai = (a[1].get(SYS_INDEX) as string | undefined) ?? '';
    const bi = (b[1].get(SYS_INDEX) as string | undefined) ?? '';
    if (ai < bi) return -1;
    if (ai > bi) return 1;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  return entries;
}
