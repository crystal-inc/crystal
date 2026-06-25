import { useMemo } from 'react';
import { useSceneStore, useSceneNode } from '@/features/editor/core/stores/scene';
import { useVariableCollections, useVariableModes } from '@/features/editor/core/variables';
import type { VariableMode, VariableCollection } from '@repo/engine/variables';

interface ModeOverridesResult {
  overrides: Record<string, string>;
  collections: ReadonlyMap<string, VariableCollection>;
  modes: ReadonlyMap<string, VariableMode>;
  setOverride: (collectionId: string, modeId: string | null) => void;
}

/**
 * Returns the per-node mode overrides for a node, along with
 * available collections/modes and a setter.
 * Subscribes per-node via `useSceneNode` for surgical re-renders.
 */
export function useModeOverrides(nodeId: string): ModeOverridesResult {
  const node = useSceneNode(nodeId);
  const collections = useVariableCollections();
  const modes = useVariableModes();

  const overrides = useMemo(
    () => node?.components.variableModeOverrides?.overrides ?? {},
    [node],
  );

  const setOverride = useMemo(() => {
    return (collectionId: string, modeId: string | null) => {
      const { getNode, updateComponent, removeComponent } = useSceneStore.getState();
      const node = getNode(nodeId);
      if (!node) return;

      const current = node.components.variableModeOverrides?.overrides ?? {};
      const next = { ...current };

      if (modeId === null) {
        delete next[collectionId];
      } else {
        next[collectionId] = modeId;
      }

      if (Object.keys(next).length === 0) {
        removeComponent(nodeId, 'variableModeOverrides');
      } else {
        updateComponent(nodeId, 'variableModeOverrides', { overrides: next });
      }
    };
  }, [nodeId]);

  return { overrides, collections, modes, setOverride };
}
