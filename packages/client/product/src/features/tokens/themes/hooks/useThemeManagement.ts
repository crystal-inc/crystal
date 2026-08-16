import { useMemo } from 'react';
import { generateId } from '@repo/shared';
import type { ThemeSetConfig } from '@repo/engine/tokens';
import {
  useThemes,
  useThemeGroups,
} from '@/features/editor/core/tokens';
import {
  createTheme,
  createThemeGroup,
  deleteTheme as deleteThemeCommand,
  editTheme,
} from '@repo/workspace';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Encapsulates all CRUD logic for managing Themes and Theme Groups.
 * Used by ManageThemesModal to keep the component focused on UI.
 */
export function useThemeManagement() {
  const allThemes = useThemes();
  const themeGroups = useThemeGroups();
  const doc = useWorkspaceDoc();

  const existingGroupNames = useMemo(
    () => [...themeGroups.values()].map((g) => g.name),
    [themeGroups],
  );

  function saveTheme(
    themeId: string | null,
    name: string,
    groupName: string,
    selectedSets: ThemeSetConfig[],
  ): void {
    void runWorkspaceAction(doc, themeId ? 'Edit theme' : 'Create theme', (mutation) => {
      const themeStore = mutation.themes();
      let group = [...themeStore.getGroups().values()].find(
        (candidate) => candidate.name === groupName,
      );
      if (!group) {
        const groupId = generateId();
        requireThemeSuccess(createThemeGroup(mutation, { id: groupId, name: groupName }));
        group = themeStore.getGroup(groupId)!;
      }
      if (!themeId) {
        requireThemeSuccess(createTheme(mutation, {
          id: generateId(),
          name,
          groupId: group.id,
          sets: selectedSets,
        }));
        return;
      }
      const current = themeStore.getTheme(themeId);
      if (!current) throw new Error(`Theme not found: ${themeId}`);
      if (current.groupId === group.id) {
        requireThemeSuccess(editTheme(doc, mutation, themeId, { name, sets: selectedSets }));
        return;
      }
      requireThemeSuccess(deleteThemeCommand(doc, mutation, themeId));
      requireThemeSuccess(createTheme(mutation, {
        id: themeId,
        name,
        groupId: group.id,
        sets: selectedSets,
      }));
    });
  }

  function deleteTheme(themeId: string): void {
    void runWorkspaceAction(doc, 'Delete theme', (mutation) =>
      requireThemeSuccess(deleteThemeCommand(doc, mutation, themeId)),
    );
  }

  return { themes: allThemes, themeGroups, existingGroupNames, saveTheme, deleteTheme };
}

function requireThemeSuccess<T extends { readonly ok: boolean }>(result: T): T {
  if (!result.ok) throw new Error(`Theme mutation failed: ${JSON.stringify(result)}`);
  return result;
}
