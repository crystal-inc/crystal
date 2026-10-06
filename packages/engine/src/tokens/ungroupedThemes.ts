import { deepFreeze } from '@repo/shared';
import type { PersistentOrderedMap } from '../collections/PersistentOrderedMap';
import { compareCodeUnits } from './ordering';
import type { TokenTheme, TokenThemeGroup } from './types';

/** The implicit switching group for themes that have no user-defined group. */
export const UNGROUPED_TOKEN_THEME_GROUP_ID = '__crystal_ungrouped_themes__';

/**
 * A shared group record can lose its JSON membership list during concurrent
 * first creation, or disappear when last-theme deletion races with creation.
 * Ungrouped membership belongs to the independently merged theme records.
 * Named groups retain their explicit membership and integrity checks.
 */
export class UngroupedThemeGroups {
  private sourceGroups:
    | PersistentOrderedMap<string, TokenThemeGroup>
    | undefined;
  private sourceThemes: PersistentOrderedMap<string, TokenTheme> | undefined;
  private snapshot: PersistentOrderedMap<string, TokenThemeGroup> | undefined;
  private ungrouped: TokenThemeGroup | undefined;

  get(
    groups: PersistentOrderedMap<string, TokenThemeGroup>,
    themes: PersistentOrderedMap<string, TokenTheme>,
  ): PersistentOrderedMap<string, TokenThemeGroup> {
    if (
      groups === this.sourceGroups &&
      themes === this.sourceThemes &&
      this.snapshot
    )
      return this.snapshot;
    const themeIds = [...themes.values()]
      .filter((theme) => theme.groupId === UNGROUPED_TOKEN_THEME_GROUP_ID)
      .map((theme) => theme.id)
      .sort(compareCodeUnits);
    let snapshot = groups;
    if (themeIds.length > 0 || groups.has(UNGROUPED_TOKEN_THEME_GROUP_ID)) {
      if (
        !this.ungrouped ||
        themeIds.length !== this.ungrouped.themeIds.length ||
        themeIds.some((id, index) => id !== this.ungrouped?.themeIds[index])
      ) {
        this.ungrouped = deepFreeze({
          id: UNGROUPED_TOKEN_THEME_GROUP_ID,
          name: 'Themes',
          themeIds,
        });
      }
      snapshot = groups.withEntry(
        UNGROUPED_TOKEN_THEME_GROUP_ID,
        this.ungrouped,
      );
    }
    this.sourceGroups = groups;
    this.sourceThemes = themes;
    this.snapshot = snapshot;
    return snapshot;
  }
}
