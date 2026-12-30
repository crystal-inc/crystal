/**
 * A copy of a JSON body (a token value, a path, points, a fill) for Yjs, so
 * that a later change on the caller's side does not reach the document.
 * Written out rather than left to `structuredClone`, which serializes every
 * small object and is a third of the time a large paste takes to write; any
 * other kind of value still goes through it.
 */
export function deepClone<T>(v: T): T {
  if (typeof v !== 'object' || v === null)
    return typeof v === 'function' || typeof v === 'symbol'
      ? structuredClone(v)
      : v;
  if (Array.isArray(v)) return v.map(deepClone) as T;
  const prototype: unknown = Object.getPrototypeOf(v);
  if (prototype !== Object.prototype && prototype !== null)
    return structuredClone(v);
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    if (key === '__proto__')
      Object.defineProperty(copy, key, {
        value: deepClone(value),
        configurable: true,
        enumerable: true,
        writable: true,
      });
    else copy[key] = deepClone(value);
  }
  return copy as T;
}
