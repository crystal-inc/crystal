import { createCacheScope } from '@repo/shared';

/** Keep input order while sharing completed ancestry within one calculation.
 * Keys stay in the caller's identity domain (node IDs or exact instance paths).
 * The scope holds at most the visited parent keys and disposes on every exit.
 */
export function filterAncestorMinimal<Value, Key>(
  values: readonly Value[],
  selected: Pick<ReadonlySet<Key>, 'has'>,
  keyOf: (value: Value) => Key,
  parentOf: (value: Value) => Value | null,
  onCycle?: () => void,
): Value[] {
  const scope = createCacheScope();
  const covered = scope.map<Key, boolean>();
  try {
    return values.filter((value) => {
      let parent = parentOf(value);
      const path = new Set<Key>();
      let hasSelectedAncestor = false;
      while (parent !== null) {
        const key = keyOf(parent);
        if (selected.has(key)) {
          hasSelectedAncestor = true;
          break;
        }
        const cached = covered.get(key);
        if (cached !== undefined) {
          hasSelectedAncestor = cached;
          break;
        }
        if (path.has(key)) {
          onCycle?.();
          break;
        }
        path.add(key);
        parent = parentOf(parent);
      }
      for (const key of path) covered.set(key, hasSelectedAncestor);
      return !hasSelectedAncestor;
    });
  } finally {
    scope.dispose();
  }
}
