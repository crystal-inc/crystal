import { useCallback, useMemo } from 'react';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { useVariableCollections, useVariableModes } from '@/features/editor/core/variables';
import type { VariableMode, VariableCollection } from '@repo/engine/variables';
import { setNodeThemeOverride } from '@repo/workspace';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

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
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const node = useSceneNode(nodeId);
  const collections = useVariableCollections();
  const modes = useVariableModes();

  const overrides = useMemo(
    () => node?.components.variableModeOverrides?.overrides ?? {},
    [node],
  );

  const setOverride = useCallback((groupId: string, themeId: string | null) => {
    if (!pageId) return;
    void runWorkspaceAction(doc, 'Set node theme', (mutation) => {
      const result = setNodeThemeOverride(doc, mutation, {
        pageId,
        sceneTarget: { kind: 'node', nodeId },
        groupId,
        themeId,
      });
      if (!result.ok) throw new Error(`Theme override failed: ${result.reason}`);
    });
  }, [doc, nodeId, pageId]);

  return { overrides, collections, modes, setOverride };
}
