/**
 * Small helpers for dot-path (variables) and slash-path (sets) manipulation.
 * Centralised so every tree-building or group-matching call goes through the
 * same boundary handling (empty segments, missing delimiters, etc.).
 */

/** Last segment of a path, or the path itself when it has no delimiters. */
export function getLeafName(path: string, delimiter = '.'): string {
  const idx = path.lastIndexOf(delimiter);
  return idx === -1 ? path : path.slice(idx + delimiter.length);
}

/** Prefix before the last delimiter, or null when the path is a single segment. */
export function getParentPath(path: string, delimiter = '.'): string | null {
  const idx = path.lastIndexOf(delimiter);
  return idx === -1 ? null : path.slice(0, idx);
}

/** Returns true if `path` is exactly `prefix` or a descendant of it. */
export function matchesPrefix(path: string, prefix: string, delimiter = '.'): boolean {
  return path === prefix || path.startsWith(prefix + delimiter);
}

/**
 * Returns true if any STRICT ancestor of `path` (i.e. excluding `path` itself)
 * is present in `ancestorSet`. Used by tree renderers to hide rows whose
 * enclosing folder is collapsed.
 *
 * Callers that want to treat the path's OWN entry as collapsing should pass
 * the leaf's parent path; folder rows should pass their own path so their
 * ancestors (not themselves) gate visibility.
 */
export function hasCollapsedAncestor(
  path: string,
  ancestorSet: ReadonlySet<string>,
  delimiter = '.',
): boolean {
  const segs = path.split(delimiter);
  for (let i = 1; i < segs.length; i++) {
    if (ancestorSet.has(segs.slice(0, i).join(delimiter))) return true;
  }
  return false;
}
