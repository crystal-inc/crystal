import { useMemo } from 'react';
import { generateId } from '@repo/shared/utils/id';
import type { ThemeSetConfig } from '@repo/engine/variables';
import {
  useVariableThemes,
  useVariableThemeGroups,
  useVariableActions,
} from '../../shared/hooks';

/**
 * Encapsulates all CRUD logic for managing variable themes and theme groups.
 * Used by ManageThemesModal to keep the component focused on UI.
 */
export function useThemeManagement() {
  const themes = useVariableThemes();
  const groups = useVariableThemeGroups();
  const actions = useVariableActions();

  const existingGroupNames = useMemo(
    () => [...groups.values()].map((g) => g.name),
    [groups],
  );

  function findOrCreateGroup(groupName: string): string {
    for (const [id, g] of groups) {
      if (g.name === groupName) return id;
    }
    const id = generateId();
    actions.addVariableThemeGroup({ id, name: groupName, themeIds: [] });
    return id;
  }

  function saveTheme(
    themeId: string | null,
    name: string,
    groupName: string,
    selectedSets: ThemeSetConfig[],
  ): void {
    const groupId = findOrCreateGroup(groupName);
    const group = groups.get(groupId);

    if (themeId) {
      actions.updateVariableTheme(themeId, { name, group: groupName, selectedSets });
      // Move between groups if group changed
      const oldTheme = themes.get(themeId);
      if (oldTheme && oldTheme.group !== groupName) {
        // Remove from old group
        for (const [gId, g] of groups) {
          if (g.themeIds.includes(themeId)) {
            const newIds = g.themeIds.filter((id) => id !== themeId);
            if (newIds.length === 0) actions.removeVariableThemeGroup(gId);
            else actions.updateVariableThemeGroup(gId, { themeIds: newIds });
            break;
          }
        }
        // Add to new group
        const currentGroup = groups.get(groupId);
        actions.updateVariableThemeGroup(groupId, {
          themeIds: [...(currentGroup?.themeIds ?? []), themeId],
        });
      }
    } else {
      const newId = generateId();
      actions.addVariableTheme({ id: newId, name, group: groupName, selectedSets });
      actions.updateVariableThemeGroup(groupId, {
        themeIds: [...(group?.themeIds ?? []), newId],
      });
    }
  }

  function deleteTheme(themeId: string): void {
    actions.removeVariableTheme(themeId);
    for (const [gId, g] of groups) {
      if (g.themeIds.includes(themeId)) {
        const newIds = g.themeIds.filter((id) => id !== themeId);
        if (newIds.length === 0) actions.removeVariableThemeGroup(gId);
        else actions.updateVariableThemeGroup(gId, { themeIds: newIds });
        break;
      }
    }
  }

  return { themes, groups, existingGroupNames, saveTheme, deleteTheme };
}
