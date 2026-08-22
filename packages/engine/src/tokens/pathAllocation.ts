export interface DuplicateGroupPrefixAllocation {
  readonly prefix: string;
  readonly pathsVisited: number;
  readonly candidateChecks: number;
}

/**
 * Index occupied copy suffixes in one pass, then probe each suffix with a
 * constant-time Set lookup. A descendant occupies its whole group prefix.
 */
export function allocateDuplicateGroupPrefix(
  paths: Iterable<string>,
  prefix: string,
): DuplicateGroupPrefixAllocation {
  const base = `${prefix}-copy`;
  const occupied = new Set<number>();
  let pathsVisited = 0;
  for (const path of paths) {
    pathsVisited += 1;
    if (path === base || path.startsWith(`${base}.`)) {
      occupied.add(1);
      continue;
    }
    if (!path.startsWith(`${base}-`)) continue;
    const rest = path.slice(base.length + 1);
    const separator = rest.indexOf('.');
    const rawSuffix = separator === -1 ? rest : rest.slice(0, separator);
    if (!/^[1-9]\d*$/.test(rawSuffix)) continue;
    const suffix = Number(rawSuffix);
    if (suffix >= 2 && Number.isSafeInteger(suffix)) occupied.add(suffix);
  }

  let suffix = 1;
  while (occupied.has(suffix)) suffix += 1;
  return Object.freeze({
    prefix: suffix === 1 ? base : `${base}-${suffix}`,
    pathsVisited,
    candidateChecks: suffix,
  });
}
