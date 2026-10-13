import { useMemo } from 'react';
import { effectiveSceneGraph } from '@repo/renderer';
import {
  resolveSceneTargets,
  sceneTargetKey,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import {
  useActiveAuthoredEditProjection,
  useAuthoredEditProjection,
} from './useAuthoredEditProjection';
import { useEffectiveSceneRevision } from './useEffectiveScene';
import { useWorkspacePresence } from '../workspace/collaboration/useWorkspacePresence';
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
 * Resolve exact targets against the rendered scene, including private geometry.
 * Authored gesture transport still decodes against its canonical base below.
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
      targets.map((target) =>
        target.kind === 'node' ? target.nodeId : target.instanceId,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- targetKey is the stable proxy for the targets array
    [targetKey],
  );
  const observedIds = useMemo(
    () => [
      ...new Set(
        nodeIds.flatMap((id) => [
          id,
          ...(committedGraph?.getAncestors(id).map((node) => node.id) ?? []),
        ]),
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- canonical changes can change ancestor dependencies
    [nodeIds, committedGraph, version],
  );
  const presence = useWorkspacePresence();
  const effectiveRevision = useEffectiveSceneRevision(
    observedIds,
    presence,
    committedGraph,
  );
  const graph = useMemo<SceneGraphLike | null>(() => {
    if (!committedGraph) return null;
    const localScene = getCurrentLocalScene(presence);
    if (!localScene?.isBasedOn(committedGraph)) return committedGraph;
    return effectiveSceneGraph(committedGraph, localScene);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revision invalidates selected effective reads
  }, [committedGraph, presence, effectiveRevision]);
  const authoredGraph = nodeIds.some((id) => !committedGraph?.getNode(id))
    ? graph
    : committedGraph;
  const authoredEdit = useActiveAuthoredEditProjection();
  // Active edits describe authored values, excluding renderer-only draft changes
  // such as creation fill suppression. Keep effective geometry for fields an
  // appearance-only gesture does not replace. Idle targets read the whole view.
  const targetGraph = authoredEdit ? authoredGraph : graph;
  const canonicalTargets = useMemo(() => {
    if (!targetGraph) return [];
    const input = {
      pageId: resolvedPageId ?? '',
      components: doc.componentIndex,
      targets: targets.filter(
        (target) => target.kind !== 'instance-layer' || resolvedPageId,
      ),
    };
    const resolved = resolveSceneTargets({ ...input, graph: targetGraph });
    if (!authoredEdit || !graph || graph === targetGraph) return resolved;
    const effectiveTargets = new Map(
      resolveSceneTargets({ ...input, graph }).map((target) => [
        sceneTargetKey(target.target),
        target,
      ]),
    );
    return resolved.map((target) => {
      const effective = effectiveTargets.get(sceneTargetKey(target.target));
      if (!effective) return target;
      return {
        ...target,
        worldAffine: effective.worldAffine,
        node: {
          ...target.node,
          components: {
            ...target.node.components,
            transform: effective.node.components.transform,
          },
        },
      };
    });
    // `version` refreshes effective source/override nodes while target identity
    // stays stable; `targetKey` avoids depending on transient Map identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    doc,
    graph,
    targetGraph,
    authoredEdit,
    resolvedPageId,
    targetKey,
    version,
  ]);
  // Committed gesture transport uses canonical coordinates; ghosts require the
  // effective graph, matching their existing projection contract.
  const resolvedTargets = useAuthoredEditProjection(
    authoredGraph,
    canonicalTargets,
  );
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
