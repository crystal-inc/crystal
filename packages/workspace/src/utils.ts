/**
 * Small generic utilities shared across the workspace package.
 *
 * - `shallowEqual` — same-keys / same-values check, used to skip redundant
 *   Y.Map writes that would otherwise bump the doc version.
 * - `deepClone` — `structuredClone` wrapper used when handing JSON bodies
 *   (variable values, path blobs, points, etc.) to Yjs so mutations on the
 *   caller's side don't alias into the tree.
 */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ak = Object.keys(a as object);
  const bk = Object.keys(b as object);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if ((a as Record<string, unknown>)[k] !== (b as Record<string, unknown>)[k]) return false;
  }
  return true;
}

export function deepClone<T>(v: T): T {
  return structuredClone(v);
}

/** Exhaustiveness helper — call in a `default:` branch with a `never` operand
 *  so TS fails the build if a new case is added without a handler. */
export function assertNever(x: never): never {
  throw new Error(`unhandled case: ${x as unknown as string}`);
}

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

/** Run a side-effecting function; log and swallow any error so one failed
 *  hook/subscriber doesn't abort the rest of the observer fan-out. */
export function safeCall(label: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.error(label, err);
  }
}

/** Snapshot-and-dispatch: copy the listener set (so unsubscribes during
 *  iteration don't skip callbacks) and invoke each with safeCall semantics. */
export function safeEmit<T>(listeners: Iterable<(arg: T) => void>, arg: T, label: string): void {
  for (const cb of [...listeners]) {
    try {
      cb(arg);
    } catch (err) {
      console.error(label, err);
    }
  }
}
