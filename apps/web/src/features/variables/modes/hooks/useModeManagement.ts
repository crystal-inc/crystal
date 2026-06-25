import { useMemo } from 'react';
import { generateId } from '@repo/shared';
import type { ModeSetConfig } from '@repo/engine/variables';
import {
  useVariableModes,
  useVariableCollections,
  useVariableActions,
} from '@/features/editor/core/variables';

/**
 * Encapsulates all CRUD logic for managing variable modes and collections.
 * Used by ManageModesModal to keep the component focused on UI.
 */
export function useModeManagement() {
  const modes = useVariableModes();
  const collections = useVariableCollections();
  const actions = useVariableActions();

  const existingCollectionNames = useMemo(
    () => [...collections.values()].map((g) => g.name),
    [collections],
  );

  function findOrCreateCollection(collectionName: string): string {
    for (const [id, g] of collections) {
      if (g.name === collectionName) return id;
    }
    const id = generateId();
    actions.addVariableCollection({ id, name: collectionName, modeIds: [] });
    return id;
  }

  function saveMode(
    modeId: string | null,
    name: string,
    collectionName: string,
    selectedSets: ModeSetConfig[],
  ): void {
    const collectionId = findOrCreateCollection(collectionName);
    const collection = collections.get(collectionId);

    if (modeId) {
      actions.updateVariableMode(modeId, { name, group: collectionName, selectedSets });
      // Move between collections if collection changed
      const oldMode = modes.get(modeId);
      if (oldMode && oldMode.group !== collectionName) {
        // Remove from old collection
        for (const [gId, g] of collections) {
          if (g.modeIds.includes(modeId)) {
            const newIds = g.modeIds.filter((id) => id !== modeId);
            if (newIds.length === 0) actions.removeVariableCollection(gId);
            else actions.updateVariableCollection(gId, { modeIds: newIds });
            break;
          }
        }
        // Add to new collection
        const currentCollection = collections.get(collectionId);
        actions.updateVariableCollection(collectionId, {
          modeIds: [...(currentCollection?.modeIds ?? []), modeId],
        });
      }
    } else {
      const newId = generateId();
      actions.addVariableMode({ id: newId, name, group: collectionName, selectedSets });
      actions.updateVariableCollection(collectionId, {
        modeIds: [...(collection?.modeIds ?? []), newId],
      });
    }
  }

  function deleteMode(modeId: string): void {
    actions.removeVariableMode(modeId);
    for (const [gId, g] of collections) {
      if (g.modeIds.includes(modeId)) {
        const newIds = g.modeIds.filter((id) => id !== modeId);
        if (newIds.length === 0) actions.removeVariableCollection(gId);
        else actions.updateVariableCollection(gId, { modeIds: newIds });
        break;
      }
    }
  }

  return { modes, collections, existingCollectionNames, saveMode, deleteMode };
}
