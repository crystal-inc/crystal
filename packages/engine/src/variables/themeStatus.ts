import type { SetStatus, VariableMode } from './types';

const STATUS_PRIORITY: Readonly<Record<SetStatus, number>> = {
  disabled: 0,
  source: 1,
  enabled: 2,
};

/**
 * Derive the effective Set capabilities contributed by active Themes.
 * `null` means no Theme is active, so callers must use manual Set statuses.
 */
export function deriveActiveThemeSetStatuses(
  setIds: Iterable<string>,
  activeThemes: Iterable<string>,
  getTheme: (themeId: string) => VariableMode | undefined,
): ReadonlyMap<string, SetStatus> | null {
  const activeThemeIds = [...activeThemes];
  if (activeThemeIds.length === 0) return null;

  const statuses = new Map<string, SetStatus>();
  for (const setId of setIds) statuses.set(setId, 'disabled');
  for (const themeId of activeThemeIds) {
    const theme = getTheme(themeId);
    if (!theme) continue;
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
