import { useMemo } from 'react';
import { generateId } from '@repo/shared';
import type { ModeSetConfig } from '@repo/engine/variables';
import {
  useVariableModes,
  useVariableCollections,
} from '@/features/editor/core/variables';
import {
  createTheme,
  createThemeGroup,
  deleteTheme,
  editTheme,
} from '@repo/workspace';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Encapsulates all CRUD logic for managing variable modes and collections.
 * Used by ManageModesModal to keep the component focused on UI.
 */
export function useModeManagement() {
  const modes = useVariableModes();
  const collections = useVariableCollections();
  const doc = useWorkspaceDoc();

  const existingCollectionNames = useMemo(
    () => [...collections.values()].map((g) => g.name),
    [collections],
  );

  function saveMode(
    modeId: string | null,
    name: string,
    collectionName: string,
    selectedSets: ModeSetConfig[],
  ): void {
    void runWorkspaceAction(doc, modeId ? 'Edit theme' : 'Create theme', (mutation) => {
      const themes = mutation.themes();
      let group = [...themes.getGroups().values()].find(
        (candidate) => candidate.name === collectionName,
      );
      if (!group) {
        const groupId = generateId();
        requireThemeSuccess(createThemeGroup(mutation, { id: groupId, name: collectionName }));
        group = themes.getGroup(groupId)!;
      }
      const sets = selectedSets.map(({ setId, status }) => ({
        setId,
        status: status === 'source' ? 'reference-only' as const : status,
      }));
      if (!modeId) {
        requireThemeSuccess(createTheme(mutation, {
          id: generateId(),
          name,
          groupId: group.id,
          sets,
        }));
        return;
      }
      const current = themes.getTheme(modeId);
      if (!current) throw new Error(`Theme not found: ${modeId}`);
      if (current.groupId === group.id) {
        requireThemeSuccess(editTheme(doc, mutation, modeId, { name, sets }));
        return;
      }
      requireThemeSuccess(deleteTheme(doc, mutation, modeId));
      requireThemeSuccess(createTheme(mutation, {
        id: modeId,
        name,
        groupId: group.id,
        sets,
      }));
    });
  }

  function deleteMode(modeId: string): void {
    void runWorkspaceAction(doc, 'Delete theme', (mutation) =>
      requireThemeSuccess(deleteTheme(doc, mutation, modeId)),
    );
  }

  return { modes, collections, existingCollectionNames, saveMode, deleteMode };
}

function requireThemeSuccess<T extends { readonly ok: boolean }>(result: T): T {
  if (!result.ok) throw new Error(`Theme mutation failed: ${JSON.stringify(result)}`);
  return result;
}
