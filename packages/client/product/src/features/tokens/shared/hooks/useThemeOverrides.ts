import { useCallback, useMemo } from 'react';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { useThemeGroups, useThemes } from '@/features/editor/core/tokens';
import type { Theme, ThemeGroup } from '@repo/engine/tokens';
import { setNodeThemeOverride } from '@repo/workspace';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

interface ThemeOverridesResult {
  overrides: Record<string, string>;
  themeGroups: ReadonlyMap<string, ThemeGroup>;
  themes: ReadonlyMap<string, Theme>;
  setOverride: (groupId: string, themeId: string | null) => void;
}

/**
 * Returns the per-node theme overrides for a node, along with
 * available themeGroups/themes and a setter.
 * Subscribes per-node via `useSceneNode` for surgical re-renders.
 */
export function useThemeOverrides(nodeId: string): ThemeOverridesResult {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const node = useSceneNode(nodeId);
  const themeGroups = useThemeGroups();
  const themes = useThemes();

  const overrides = useMemo(
    () => node?.components.themeOverrides?.overrides ?? {},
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

  return { overrides, themeGroups, themes, setOverride };
}
