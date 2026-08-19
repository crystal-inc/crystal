import { useMemo } from 'react';
import { generateId } from '@repo/shared';
import type { TokenThemeSetConfig } from '@repo/engine/tokens';
import {
  useTokenThemes,
  useTokenThemeGroups,
} from '@/features/editor/core/tokens';
import {
  createTokenTheme,
  createTokenThemeGroup,
  deleteTokenTheme as deleteTokenThemeCommand,
  editTokenTheme,
} from '@repo/workspace';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Encapsulates all CRUD logic for managing Token Themes and Token Theme Groups.
 * Used by ManageTokenThemesModal to keep the component focused on UI.
 */
export function useTokenThemeManagement() {
  const allTokenThemes = useTokenThemes();
  const themeGroups = useTokenThemeGroups();
  const doc = useWorkspaceDoc();

  const existingGroupNames = useMemo(
    () => [...themeGroups.values()].map((g) => g.name),
    [themeGroups],
  );

  function saveTokenTheme(
    themeId: string | null,
    name: string,
    groupName: string,
    selectedSets: TokenThemeSetConfig[],
  ): void {
    void runWorkspaceAction(doc, themeId ? 'Edit theme' : 'Create theme', (mutation) => {
      const tokenThemeStore = mutation.themes();
      let group = [...tokenThemeStore.getGroups().values()].find(
        (candidate) => candidate.name === groupName,
      );
      if (!group) {
        const groupId = generateId();
        requireTokenThemeSuccess(createTokenThemeGroup(mutation, { id: groupId, name: groupName }));
        group = tokenThemeStore.getGroup(groupId)!;
      }
      if (!themeId) {
        requireTokenThemeSuccess(createTokenTheme(mutation, {
          id: generateId(),
          name,
          groupId: group.id,
          sets: selectedSets,
        }));
        return;
      }
      const current = tokenThemeStore.getTokenTheme(themeId);
      if (!current) throw new Error(`Theme not found: ${themeId}`);
      if (current.groupId === group.id) {
        requireTokenThemeSuccess(editTokenTheme(doc, mutation, themeId, { name, sets: selectedSets }));
        return;
      }
      requireTokenThemeSuccess(deleteTokenThemeCommand(doc, mutation, themeId));
      requireTokenThemeSuccess(createTokenTheme(mutation, {
        id: themeId,
        name,
        groupId: group.id,
        sets: selectedSets,
      }));
    });
  }

  function deleteTokenTheme(themeId: string): void {
    void runWorkspaceAction(doc, 'Delete theme', (mutation) =>
      requireTokenThemeSuccess(deleteTokenThemeCommand(doc, mutation, themeId)),
    );
  }

  return { themes: allTokenThemes, themeGroups, existingGroupNames, saveTokenTheme, deleteTokenTheme };
}

function requireTokenThemeSuccess<T extends { readonly ok: boolean }>(result: T): T {
  if (!result.ok) throw new Error(`Theme mutation failed: ${JSON.stringify(result)}`);
  return result;
}
