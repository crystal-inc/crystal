import { useMemo } from 'react';
import {
  resolveSceneTarget,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { useAuthoredEditProjection } from './useAuthoredEditProjection';
import { useSceneSelection } from './useSelection';

/** Active scene graph behind the editor's domain-hook boundary. */
export function useSceneGraph() {
  return useSceneStore((state) => state.graph);
}

/** Active-page-first page routing behind the editor's domain-hook boundary. */
export function useScenePageId() {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const activePageId = useActivePageStore((state) => state.activePageId);
  return graph ? resolveScenePageId(doc, graph, activePageId) : undefined;
}

/** Resolve arbitrary exact targets against one coherent reactive scene snapshot. */
export function useResolvedSceneTargets(targets: readonly SceneTarget[]) {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const version = useSceneStore((state) => state.version);
  const pageId = useActivePageStore((state) => state.activePageId);
  const resolvedPageId = graph
    ? resolveScenePageId(doc, graph, pageId)
    : undefined;
  const targetKey = targets.map(sceneTargetKey).join('\n');
  const canonicalTargets = useMemo(() => {
    if (!graph) return [];
    return targets.flatMap((target) => {
      if (target.kind === 'instance-layer' && !resolvedPageId) return [];
      const resolved = resolveSceneTarget({
        pageId: resolvedPageId ?? '',
        graph,
        components: doc.componentIndex,
        target,
      });
      return resolved ? [resolved] : [];
    });
    // `version` refreshes effective source/override nodes while target identity
    // stays stable; `targetKey` avoids depending on transient Map identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, graph, resolvedPageId, targetKey, version]);
  const resolvedTargets = useAuthoredEditProjection(graph, canonicalTargets);
  return { targets: resolvedTargets, graph, pageId: resolvedPageId } as const;
}

/** One coherent reactive snapshot of exact selected scene targets. */
export function useSelectedScene() {
  const selection = useSceneSelection();
  const selectedTargets = [...selection.targets.values()];
  const { targets, graph } = useResolvedSceneTargets(selectedTargets);
  const ids = useMemo(
    () =>
      targets.flatMap(({ target }) =>
        target.kind === 'node' ? [target.nodeId] : [],
      ),
    [targets],
  );
  const nodes = useMemo(() => targets.map(({ node }) => node), [targets]);
  return { selection, targets, ids, nodes, graph } as const;
}
