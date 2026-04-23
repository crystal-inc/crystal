/**
 * `deepClone` — `structuredClone` wrapper used when handing JSON bodies
 * (variable values, path blobs, points, etc.) to Yjs so mutations on the
 * caller's side don't alias into the tree.
 */
export function deepClone<T>(v: T): T {
  return structuredClone(v);
}
