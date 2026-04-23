/** Get-or-create for `Map<K, Set<V>>` — returns the existing set or installs a
 *  fresh one. Used by subscription registries and parent-indexed sets. */
export function getOrCreateSet<K, V>(map: Map<K, Set<V>>, key: K): Set<V> {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  return set;
}
