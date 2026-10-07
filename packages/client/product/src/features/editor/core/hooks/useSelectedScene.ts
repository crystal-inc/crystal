import { useMemo } from 'react';
import { effectiveSceneGraph } from '@repo/renderer';
import {
  resolveSceneTargets,
  sceneTargetKey,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import { useCanvasSceneStore } from './useCanvasState';
import { useCanvasPageStore } from './useCanvasState';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { useAuthoredEditProjection } from './useAuthoredEditProjection';
import { useOverlayOnlySceneNodes } from './useEffectiveScene';
import { useSceneSelection } from './useSelection';

/** Active scene graph behind the editor's domain-hook boundary. */
export function useSceneGraph() {
  return useCanvasSceneStore((state) => state.graph);
}

/** Active-page-first page routing behind the editor's domain-hook boundary. */
export function useScenePageId() {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const activePageId = useCanvasPageStore((state) => state.activePageId);
  return graph ? resolveScenePageId(doc, graph, activePageId) : undefined;
}

/**
 * Resolve targets against one reactive scene snapshot. The overlay is read only for
 * targets the committed graph lacks (an Option-drag ghost); reading a scrub's own
 * override back would feed a field its own preview.
 */
export function useResolvedSceneTargets(targets: readonly SceneTarget[]) {
  const session = useOptionalCanvasSession();
  const doc = useWorkspaceDoc();
  const committedGraph = useSceneGraph();
  const version = useCanvasSceneStore((state) => state.version);
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const resolvedPageId = committedGraph
    ? resolveScenePageId(doc, committedGraph, pageId)
    : undefined;
  const targetKey = targets.map(sceneTargetKey).join('\n');
  const nodeIds = useMemo(
    () =>
      targets.flatMap((target) =>
        target.kind === 'node' ? [target.nodeId] : [],
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- targetKey is the stable proxy for the targets array
    [targetKey],
  );
  const overlayOnlyNodes = useOverlayOnlySceneNodes(nodeIds);
  const graph = useMemo<SceneGraphLike | null>(() => {
    if (!committedGraph) return null;
    const localScene = session
      ? session.getLocalScene()
      : getCurrentLocalScene();
    if (!localScene || overlayOnlyNodes.length === 0) return committedGraph;
    return effectiveSceneGraph(committedGraph, localScene);
  }, [committedGraph, overlayOnlyNodes, session]);
  const canonicalTargets = useMemo(() => {
    if (!graph) return [];
    return resolveSceneTargets({
      pageId: resolvedPageId ?? '',
      graph,
      components: doc.componentIndex,
      targets: targets.filter(
        (target) => target.kind !== 'instance-layer' || resolvedPageId,
      ),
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
