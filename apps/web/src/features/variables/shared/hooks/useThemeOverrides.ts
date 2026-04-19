import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useVariableThemeGroups, useVariableThemes } from './useVariables';
import type { VariableTheme, VariableThemeGroup } from '@repo/engine/variables';

interface ThemeOverridesResult {
  overrides: Record<string, string>;
  themeGroups: ReadonlyMap<string, VariableThemeGroup>;
  themes: ReadonlyMap<string, VariableTheme>;
  setOverride: (groupId: string, themeId: string | null) => void;
}

/**
 * Returns the per-node theme overrides for a node, along with
 * available theme groups/themes and a setter.
 * Subscribes to per-node version for surgical re-renders.
 */
export function useThemeOverrides(nodeId: string): ThemeOverridesResult {
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));
  const themeGroups = useVariableThemeGroups();
  const themes = useVariableThemes();

  const overrides = useMemo(() => {
    const node = useSceneStore.getState().graph.getNode(nodeId);
    return node?.components.variableThemeOverrides?.overrides ?? {};
  }, [nodeId, nodeVersion]);

  const setOverride = useMemo(() => {
    return (groupId: string, themeId: string | null) => {
      const { getNode, updateComponent, removeComponent } = useSceneStore.getState();
      const node = getNode(nodeId);
      if (!node) return;

      const current = node.components.variableThemeOverrides?.overrides ?? {};
      const next = { ...current };

      if (themeId === null) {
        delete next[groupId];
      } else {
        next[groupId] = themeId;
      }

      if (Object.keys(next).length === 0) {
        removeComponent(nodeId, 'variableThemeOverrides');
      } else {
        updateComponent(nodeId, 'variableThemeOverrides', { overrides: next });
      }
    };
  }, [nodeId]);

  return { overrides, themeGroups, themes, setOverride };
}
