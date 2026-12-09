import { isCanonicalByteArray } from '../canonicalJson';

/** Deeply freezes an object graph in place, including cyclic graphs, without cloning it. */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  const pending: object[] = [value];
  const seen = new WeakSet<object>();
  while (pending.length > 0) {
    const current = pending.pop()!;
    // The canonical codec already owns and froze every byte. Even Object.isFrozen
    // can scan all indexed properties on WebKit when it sees these arrays.
    if (isCanonicalByteArray(current) || seen.has(current)) continue;
    seen.add(current);
    for (const child of Object.values(current)) {
      if (child !== null && typeof child === 'object') pending.push(child);
    }
    Object.freeze(current);
  }
  return value;
}
