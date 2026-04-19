import type { VariableSet, VariableTheme, VariableThemeGroup } from '@repo/engine/variables';

/** Compute per-set coverage for a theme group: how many of the total paths each set covers. */
export function computeSetCoverage(
  sets: ReadonlyMap<string, VariableSet>,
  themeGroup: VariableThemeGroup,
  themes: ReadonlyMap<string, VariableTheme>,
): Map<string, { covered: number; total: number }> {
  const participatingSetIds = new Set<string>();
  for (const themeId of themeGroup.themeIds) {
    const theme = themes.get(themeId);
    if (!theme) continue;
    for (const sc of theme.selectedSets) {
      if (sc.status !== 'disabled') participatingSetIds.add(sc.setId);
    }
  }

  const allPaths = new Set<string>();
  for (const setId of participatingSetIds) {
    const set = sets.get(setId);
    if (!set) continue;
    for (const path of Object.keys(set.variables)) allPaths.add(path);
  }

  const total = allPaths.size;
  const result = new Map<string, { covered: number; total: number }>();
  for (const setId of participatingSetIds) {
    const set = sets.get(setId);
    if (!set) continue;
    let covered = 0;
    for (const path of allPaths) {
      if (path in set.variables) covered++;
    }
    result.set(setId, { covered, total });
  }
  return result;
}
