import { useCallback, useMemo } from 'react';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import {
  useTokenThemeGroups,
  useTokenThemes,
} from '@/features/editor/core/tokens';
import type { TokenTheme, TokenThemeGroup } from '@repo/engine/tokens';
import { setNodeTokenThemeOverride } from '@repo/workspace';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';

interface TokenThemeOverridesResult {
  overrides: Record<string, string>;
  themeGroups: ReadonlyMap<string, TokenThemeGroup>;
  themes: ReadonlyMap<string, TokenTheme>;
  setOverride: (groupId: string, themeId: string | null) => void;
}

/**
 * Returns the per-node theme overrides for a node, along with
 * available themeGroups/themes and a setter.
 * Subscribes per-node via `useSceneNode` for surgical re-renders.
 */
export function useTokenThemeOverrides(
  nodeId: string,
): TokenThemeOverridesResult {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const node = useSceneNode(nodeId);
  const themeGroups = useTokenThemeGroups();
  const themes = useTokenThemes();

  const overrides = useMemo(
    () => node?.components.themeOverrides?.overrides ?? {},
    [node],
  );

  const setOverride = useCallback(
    (groupId: string, themeId: string | null) => {
      if (!pageId) return;
      void runWorkspaceAction(doc, 'Set node theme', (mutation) => {
        const result = setNodeTokenThemeOverride(
          doc,
          mutation,
          {
            pageId,
            sceneTarget: { kind: 'node', nodeId },
            groupId,
            themeId,
          },
          TOKEN_GEOMETRY_PROPAGATION,
        );
        if (!result.ok)
          throw new Error(`Theme override failed: ${result.reason}`);
      });
    },
    [doc, nodeId, pageId],
  );

  return { overrides, themeGroups, themes, setOverride };
}
