import { useState, useCallback, useEffect } from 'react';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  sceneTargetKey,
  type SceneGraph,
  type SceneGraphCausalBatchInfo,
  type SceneGraphLike,
  type SceneTargetKey,
} from '@repo/engine/scene';
import { useCanvasSceneStore } from '@/features/editor/core/hooks/useCanvasState';

/**
 * Every node id that is a parent of at least one other node. Collapsing all of
 * them leaves only depth-0 roots visible in the tree (deeper rows stay hidden
 * until the user expands an ancestor).
 */
export function computeInitialCollapsedKeys(
  nodes: ReadonlyMap<string, BaseNode>,
): Set<SceneTargetKey> {
  const parents = new Set<SceneTargetKey>();
  for (const node of nodes.values()) {
    if (node.parentId)
      parents.add(sceneTargetKey(nodeSceneTarget(node.parentId)));
  }
  return parents;
}

/**
 * Containers an agent batch created. They start collapsed so an agent building
 * a deep design does not expand every row it writes; user-created nodes keep
 * the default (expanded) state.
 */
export function agentCreatedCollapseKeys(
  graph: Pick<SceneGraphLike, 'getNode'>,
  batch: Pick<SceneGraphCausalBatchInfo, 'source' | 'facts'>,
): SceneTargetKey[] {
  if (batch.source.kind !== 'agent') return [];
  const keys: SceneTargetKey[] = [];
  for (const fact of batch.facts) {
    if (fact.kind !== 'node' || fact.change !== 'added') continue;
    const node = graph.getNode(fact.nodeId);
    if (node && (hasComponent(node, 'children') || hasComponent(node, 'instance')))
      keys.push(sceneTargetKey(nodeSceneTarget(node.id)));
  }
  return keys;
}

/** Manages the set of collapsed layer node IDs. Seeds "only roots visible"
 *  once per page (when the graph first has nodes). */
export function useLayerCollapse() {
  const [collapsedKeys, setCollapsedKeys] = useState<Set<SceneTargetKey>>(
    new Set(),
  );

  const toggleCollapse = useCallback((key: SceneTargetKey) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // Seed-once per graph: collapse all parents so only roots show on first load.
  // The graph hydrates asynchronously, so `graph` identity can be set BEFORE its
  // nodes exist — the first non-empty pass is what seeds. No effect: the seeding
  // is done by ADJUSTING STATE DURING RENDER when the graph changes (React's
  // documented alternative to a sync effect), guarded by `seededGraph` so it
  // runs exactly once per graph and never re-collapses after the user expands a
  // row.
  const graph = useCanvasSceneStore((s) => s.graph);
  // Subscribe to structuralVersion (bumps on add/remove/reparent) purely to
  // drive the re-render that re-runs the seeding check below as nodes hydrate /
  // on page switch — the value itself is unused.
  useCanvasSceneStore((s) => s.structuralVersion);
  const [seededGraph, setSeededGraph] = useState<SceneGraph | null>(null);
  if (graph && graph !== seededGraph) {
    const nodes = graph.getAllNodes();
    if (nodes.size > 0) {
      setSeededGraph(graph);
      setCollapsedKeys(computeInitialCollapsedKeys(nodes));
    }
  }

  // External subscription: agent batches arrive outside React.
  useEffect(
    () =>
      graph?.subscribeAll(
        (_dirtyIds, batch) => {
          const keys = agentCreatedCollapseKeys(graph, batch);
          if (keys.length === 0) return;
          setCollapsedKeys((prev) => {
            const next = new Set(prev);
            for (const key of keys) next.add(key);
            return next;
          });
        },
        { causal: true },
      ),
    [graph],
  );

  return { collapsedKeys, setCollapsedKeys, toggleCollapse };
}
