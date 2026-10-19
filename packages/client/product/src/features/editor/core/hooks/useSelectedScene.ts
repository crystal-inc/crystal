import { useSceneTargetRevision } from './useSceneTargetRevision';
import { useMemo } from 'react';
import { effectiveSceneGraph } from '@repo/renderer';
import {
  resolveSceneTargets,
  sceneTargetKey,
  type SceneGraphLike,
  type ResolvedSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { useCanvasSceneStore } from './useCanvasState';
import { useCanvasPageStore } from './useCanvasState';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import {
  useAuthoredEditProjection,
  useActiveAuthoredEditProjection,
  type AuthoredProjectionDependency,
} from './useAuthoredEditProjection';
import {
  useEffectiveSceneRevision,
  useOverlayOnlySceneNodes,
} from './useEffectiveScene';
import { useWorkspacePresence } from '../workspace/collaboration/useWorkspacePresence';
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
export function useResolvedSceneTargets(
  targets: readonly SceneTarget[],
  dependency: AuthoredProjectionDependency = 'all',
) {
  const session = useOptionalCanvasSession();
  const doc = useWorkspaceDoc();
  const committedGraph = useSceneGraph();
  const targetKey = targets.map(sceneTargetKey).join('\n');
  const version = useSceneTargetRevision(
    doc,
    committedGraph,
    targets,
    targetKey,
    dependency,
  );
  const pageId = useCanvasPageStore((state) => state.activePageId);

  const resolvedPageId = committedGraph
    ? resolveScenePageId(doc, committedGraph, pageId)
    : undefined;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- canonical revision invalidates mutable ancestor dependencies
    [nodeIds, committedGraph, version],
  );
  const presence = useWorkspacePresence();
  const overlayOnlyNodes = useOverlayOnlySceneNodes(nodeIds);
  const effectiveRevision = useEffectiveSceneRevision(
    dependency === 'all' ? observedIds : [],
    presence,
    committedGraph,
  );
  const graph = useMemo<SceneGraphLike | null>(() => {
    if (!committedGraph) return null;
    if (dependency === 'except-position' && overlayOnlyNodes.length === 0)
      return committedGraph;
    const localScene = session
      ? session.getLocalScene()
      : getCurrentLocalScene(presence);
    if (!localScene?.isBasedOn(committedGraph)) return committedGraph;
    return effectiveSceneGraph(committedGraph, localScene);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- effective revision invalidates mutable LocalScene projection reads
  }, [
    committedGraph,
    effectiveRevision,
    session,
    presence,
    dependency,
    overlayOnlyNodes,
  ]);
  const authoredGraph = nodeIds.some((id) => !committedGraph?.getNode(id))
    ? graph
    : committedGraph;
  const authoredEdit = useActiveAuthoredEditProjection(
    undefined,
    dependency === 'all',
  );
  const targetGraph = authoredEdit ? authoredGraph : graph;
  const canonicalTargets = useMemo(() => {
    if (!targetGraph) return [];
    const resolved = resolveSceneTargets({
      pageId: resolvedPageId ?? '',
      graph: targetGraph,
      components: doc.componentIndex,
      targets: targets.filter(
        (target) => target.kind !== 'instance-layer' || resolvedPageId,
      ),
    });
    if (!authoredEdit || !graph || graph === targetGraph) return resolved;
    const effectiveTargets = new Map(
      resolveSceneTargets({
        pageId: resolvedPageId ?? '',
        graph,
        components: doc.componentIndex,
        targets: targets.filter(
          (target) => target.kind !== 'instance-layer' || resolvedPageId,
        ),
      }).map((target) => [sceneTargetKey(target.target), target]),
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
  const resolvedTargets = useAuthoredEditProjection(
    authoredGraph,
    canonicalTargets,
    dependency,
  );
  return {
    targets: resolvedTargets,
    canonicalTargets,
    graph,
    pageId: resolvedPageId,
  } as const;
}

/** One coherent reactive snapshot of exact selected scene targets. */
export function useSelectedScene(
  dependency: AuthoredProjectionDependency = 'all',
) {
  const selection = useSceneSelection();
  const selectedTargets = [...selection.targets.values()];
  const { targets, canonicalTargets, graph } = useResolvedSceneTargets(
    selectedTargets,
    dependency,
  );
  // Membership belongs to the resolved source snapshot. An authored geometry
  // preview changes node values, not the addresses that style policies traverse.
  // Source edits (including hierarchy/overlay creation) replace this snapshot.
  const addresses = useMemo(
    () => canonicalTargets.map(({ target }) => target),
    [canonicalTargets],
  );
  const ids = useMemo(
    () =>
      addresses.flatMap((target) =>
        target.kind === 'node' ? [target.nodeId] : [],
      ),
    [addresses],
  );
  const nodes = useMemo(() => targets.map(({ node }) => node), [targets]);
  return { selection, targets, addresses, ids, nodes, graph } as const;
}

/** Resolve overlapping target groups against one authored-edit snapshot.
 * Existing resolved targets belong to this caller's current snapshot. Only
 * missing targets enter the scene resolver; group order and exact addresses
 * remain intact. Indexes belong to the current input snapshot and are bounded
 * by its supplied addresses; no process-level scene data is retained.
 */
export function useResolvedSceneTargetGroups<K extends string>(
  groups: Readonly<Record<K, readonly SceneTarget[]>>,
  existing: readonly ResolvedSceneTarget[],
  dependency: AuthoredProjectionDependency = 'all',
): Readonly<Record<K, readonly ResolvedSceneTarget[]>> {
  // An address index for this immutable input snapshot, bounded by its group
  // membership. React releases the prior index when either input is replaced.
  const index = useMemo(() => {
    const entries = Object.entries(groups) as [K, readonly SceneTarget[]][];
    const shared = new Set<K>();
    for (const [name, group] of entries) {
      if (
        group.length === existing.length &&
        group.every((target, index) => {
          const current = existing[index]!.target;
          return target.kind === 'node' && current.kind === 'node'
            ? target.nodeId === current.nodeId
            : sceneTargetKey(target) === sceneTargetKey(current);
        })
      )
        shared.add(name);
    }
    // Equal groups use the caller's exact snapshot. Index only addresses that
    // still need resolution; no keys or node objects are recreated for shared groups.
    const remaining = entries.filter(
      ([name, group]) => !shared.has(name) && group.length > 0,
    );
    const resolved = new Map(
      remaining.length > 0
        ? existing.map(
            (target) => [sceneTargetKey(target.target), target] as const,
          )
        : [],
    );
    const missing = new Map<string, SceneTarget>();
    for (const [, group] of remaining) {
      for (const target of group) {
        const key = sceneTargetKey(target);
        if (!resolved.has(key)) missing.set(key, target);
      }
    }
    return { entries, shared, resolved, missing };
  }, [groups, existing]);
  const additional = useResolvedSceneTargets(
    [...index.missing.values()],
    dependency,
  );
  return useMemo(() => {
    const resolved = new Map(index.resolved);
    for (const target of additional.targets)
      resolved.set(sceneTargetKey(target.target), target);
    return Object.fromEntries(
      index.entries.map(([name, group]) => [
        name,
        index.shared.has(name)
          ? existing
          : group.flatMap((target) => {
              const value = resolved.get(sceneTargetKey(target));
              return value ? [value] : [];
            }),
      ]),
    ) as Record<K, readonly ResolvedSceneTarget[]>;
  }, [index, existing, additional.targets]);
}
