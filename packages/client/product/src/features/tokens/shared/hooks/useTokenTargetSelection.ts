import { useMemo } from 'react';
import { resolvePropertySourceNode } from '@repo/engine/tokens';
import { useScenePageId, useSelectedScene } from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

/** Token menus and Apply inspect the same effective properties as the writer. */
export function useTokenTargetSelection() {
  const { targets, graph } = useSelectedScene();
  const pageId = useScenePageId();
  const doc = useWorkspaceDoc();
  return useMemo(() => {
    if (pageId === undefined || graph === null) return targets;
    const context = { pageId, graph, components: doc.componentIndex };
    return targets.map((resolved) => ({
      ...resolved,
      node: resolvePropertySourceNode(context, resolved),
    }));
  }, [targets, graph, pageId, doc]);
}
