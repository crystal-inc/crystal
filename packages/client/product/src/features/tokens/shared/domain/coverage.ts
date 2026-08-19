import type {
  MaterializedTokenSet,
  TokenTheme,
  TokenThemeGroup,
} from '@repo/engine/tokens';

/** Compute per-set coverage for a collection: how many of the total paths each set covers. */
export function computeSetCoverage(
  sets: ReadonlyMap<string, MaterializedTokenSet>,
  collection: TokenThemeGroup,
  modes: ReadonlyMap<string, TokenTheme>,
): Map<string, { covered: number; total: number }> {
  const participatingSetIds = new Set<string>();
  for (const themeId of collection.themeIds) {
    const mode = modes.get(themeId);
    if (!mode) continue;
    for (const sc of mode.sets) {
      if (sc.status !== 'disabled') participatingSetIds.add(sc.setId);
    }
  }

  const allPaths = new Set<string>();
  for (const setId of participatingSetIds) {
    const set = sets.get(setId);
    if (!set) continue;
    for (const token of set.tokens.values()) {
      allPaths.add(token.path ?? token.name);
    }
  }

  const total = allPaths.size;
  const result = new Map<string, { covered: number; total: number }>();
  for (const setId of participatingSetIds) {
    const set = sets.get(setId);
    if (!set) continue;
    let covered = 0;
    const setPaths = new Set(
      [...set.tokens.values()].map((token) => token.path ?? token.name),
    );
    for (const path of allPaths) if (setPaths.has(path)) covered++;
    result.set(setId, { covered, total });
  }
  return result;
}
