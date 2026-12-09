import type { TokenSetStatus, TokenThemeGroup, TokenTheme } from './types';

const STATUS_PRIORITY: Readonly<Record<TokenSetStatus, number>> = {
  disabled: 0,
  'reference-only': 1,
  enabled: 2,
};

/**
 * Derive the effective Set capabilities contributed by active Token Themes.
 * `null` means no Token Theme is active, so callers must use manual Set statuses.
 */
export function deriveActiveTokenThemeSetStatuses(
  setIds: Iterable<string>,
  activeThemes: Iterable<readonly [string, string]>,
  getTokenTheme: (themeId: string) => TokenTheme | undefined,
  getGroup: (groupId: string) => TokenThemeGroup | undefined,
): ReadonlyMap<string, TokenSetStatus> | null {
  const activeTokenThemeEntries = [...activeThemes];
  if (activeTokenThemeEntries.length === 0) return null;

  const statuses = new Map<string, TokenSetStatus>();
  for (const setId of setIds) statuses.set(setId, 'disabled');
  for (const [groupId, themeId] of activeTokenThemeEntries) {
    const group = getGroup(groupId);
    if (
      !group ||
      !group.themeIds.includes(themeId) ||
      !getTokenTheme(themeId)
    ) {
      return statuses;
    }
  }
  for (const [groupId, themeId] of activeTokenThemeEntries) {
    const group = getGroup(groupId);
    const tokenTheme = getTokenTheme(themeId);
    if (!group || !tokenTheme || !group.themeIds.includes(themeId)) continue;
    for (const configured of tokenTheme.sets) {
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
