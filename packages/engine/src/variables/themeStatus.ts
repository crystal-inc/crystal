import type { TokenSetStatus, VariableCollection, VariableMode } from './types';

const STATUS_PRIORITY: Readonly<Record<TokenSetStatus, number>> = {
  disabled: 0,
  'reference-only': 1,
  enabled: 2,
};

/**
 * Derive the effective Set capabilities contributed by active Themes.
 * `null` means no Theme is active, so callers must use manual Set statuses.
 */
export function deriveActiveThemeSetStatuses(
  setIds: Iterable<string>,
  activeThemes: Iterable<readonly [string, string]>,
  getTheme: (themeId: string) => VariableMode | undefined,
  getGroup: (groupId: string) => VariableCollection | undefined,
): ReadonlyMap<string, TokenSetStatus> | null {
  const activeThemeEntries = [...activeThemes];
  if (activeThemeEntries.length === 0) return null;

  const statuses = new Map<string, TokenSetStatus>();
  for (const setId of setIds) statuses.set(setId, 'disabled');
  for (const [groupId, themeId] of activeThemeEntries) {
    const group = getGroup(groupId);
    if (!group || !group.modeIds.includes(themeId) || !getTheme(themeId)) {
      return statuses;
    }
  }
  for (const [groupId, themeId] of activeThemeEntries) {
    const group = getGroup(groupId);
    const theme = getTheme(themeId);
    if (!group || !theme || !group.modeIds.includes(themeId)) continue;
    for (const configured of theme.selectedSets) {
      const current = statuses.get(configured.setId);
      if (
        current !== undefined &&
        STATUS_PRIORITY[configured.status] > STATUS_PRIORITY[current]
      ) {
        statuses.set(configured.setId, configured.status);
      }
    }
  }
  return statuses;
}
