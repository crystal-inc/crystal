import {
  generateKeyBetween,
  generateNKeysBetween,
} from 'jittered-fractional-indexing';

/**
 * Fractional-index helpers used wherever siblings need a reorder-safe order:
 * scene-graph children, page tab order, fills/strokes/effects/points entries,
 * subpaths, variable sets, workspace-index entries.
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

/**
 * Compare two index strings for sort order. `null` / `undefined` entries
 * sort last — helpful for rebuilding arrays when a value is mid-migration.
 */
export function compareIndices(a: string | null | undefined, b: string | null | undefined): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
