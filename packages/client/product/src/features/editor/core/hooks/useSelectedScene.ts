import { useMemo } from 'react';
import { effectiveSceneGraph } from '@repo/renderer';
import {
  resolveSceneTarget,
  sceneTargetKey,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { useAuthoredEditProjection } from './useAuthoredEditProjection';
import { useEffectiveSceneNodes } from './useEffectiveScene';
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

/**
 * Resolve arbitrary exact targets against one coherent reactive scene snapshot.
 *
 * The snapshot is the scene as it is DRAWN, not as it was last committed: the
 * authored-gesture projection below already layers a live drag's transforms on
 * top, and this adds the other half of the same picture — the `LocalScene`
 * overlay. An Option-drag's copy exists only there, and the surfaces built on
 * this hook (the properties panel and its sections) are the ones that describe
 * what a gesture is currently CARRYING. Layers and the accessibility mirror
 * read the committed graph instead, so a ghost stays out of both.
 *
 * The overlay is consulted ONLY when it carries a target the committed graph
 * does not have. That is not an optimisation: a panel scrub previews itself
 * onto the overlay as an OVERRIDE on a real node, and reading those back would
 * feed a field its own preview. So the projection answers the one question the
 * committed graph cannot — "where did this id come from?" — and for every
 * ordinary selection the graph is returned verbatim, which makes the
 * unchanged-for-committed-nodes claim structural rather than a thing to test.
 */
export function useResolvedSceneTargets(targets: readonly SceneTarget[]) {
  const doc = useWorkspaceDoc();
  const committedGraph = useSceneGraph();
  const version = useSceneStore((state) => state.version);
  const pageId = useActivePageStore((state) => state.activePageId);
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
  const effectiveNodes = useEffectiveSceneNodes(nodeIds);
  const graph = useMemo<SceneGraphLike | null>(() => {
    if (!committedGraph) return null;
    const localScene = getCurrentLocalScene();
    if (!localScene) return committedGraph;
    const carriesOverlayOnlyTarget = effectiveNodes.some(
      ({ id }) => committedGraph.getNode(id) === undefined,
    );
    return carriesOverlayOnlyTarget
      ? effectiveSceneGraph(committedGraph, localScene)
      : committedGraph;
  }, [committedGraph, effectiveNodes]);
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
