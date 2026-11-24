import { useState, useCallback, useEffect, useRef } from 'react';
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
import { arrivesCollapsed } from '@/features/editor/core/layers/arrivingCollapsed';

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

/** What a batch does to a row: a node gone (`false`), one an agent or an
 * import created (`true`), a new node (`'new'`), or one Undo brought back with
 * the state it had. */
type CollapseChange = boolean | 'new' | 'restore';

/** Snapshot membership changes while the batch still describes the live graph. */
function collapseChanges(
  graph: Pick<SceneGraphLike, 'getNode'>,
  batch: Pick<SceneGraphCausalBatchInfo, 'source' | 'facts'>,
): Map<SceneTargetKey, CollapseChange> {
  const changes = new Map<SceneTargetKey, CollapseChange>();
  for (const fact of batch.facts) {
    if (fact.kind !== 'node') continue;
    const key = sceneTargetKey(nodeSceneTarget(fact.nodeId));
    if (fact.change !== 'added') changes.set(key, false);
    else changes.set(key, batch.source.kind === 'local-undo' ? 'restore' : 'new');
    if (fact.change === 'added' && arrivesCollapsed(fact.nodeId)) {
      changes.set(key, true);
      continue;
    }
    if (batch.source.kind !== 'agent' || fact.change === 'removed') continue;
    const node = graph.getNode(fact.nodeId);
    if (node && (hasComponent(node, 'children') || hasComponent(node, 'instance')))
      changes.set(sceneTargetKey(nodeSceneTarget(fact.nodeId)), true);
  }
  return changes;
}

const MAX_REMEMBERED_REMOVALS = 4096;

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
  // Rows collapsed when their node was removed, so Undo restores them as they
  // were. A node that comes back any other way is new and starts expanded.
  const removedCollapsed = useRef(new Set<SceneTargetKey>());
  if (graph && graph !== seededGraph) {
    const nodes = graph.getAllNodes();
    if (nodes.size > 0) {
      setSeededGraph(graph);
      setCollapsedKeys(computeInitialCollapsedKeys(nodes));
    }
  }

  // Track node lifetimes and agent creations from external graph batches.
  useEffect(
    () =>
      graph?.subscribeAll(
        (_dirtyIds, batch) => {
          const changes = collapseChanges(graph, batch);
          if (changes.size === 0) return;
          setCollapsedKeys((prev) => {
            let next = prev;
            const removed = removedCollapsed.current;
            // Idempotent: React may run an updater twice.
            for (const [key, change] of changes) {
              let collapsed: boolean;
              if (change === 'restore') {
                collapsed = removed.has(key);
              } else if (change === false && prev.has(key)) {
                removed.add(key);
                // Bounded: Undo reaches back a limited number of actions.
                if (removed.size > MAX_REMEMBERED_REMOVALS)
                  removed.delete(removed.values().next().value!);
                collapsed = false;
              } else {
                removed.delete(key);
                collapsed = change === true;
              }
              if (next.has(key) === collapsed) continue;
              if (next === prev) next = new Set(prev);
              if (collapsed) next.add(key);
              else next.delete(key);
            }
            return next;
          });
        },
        { causal: true },
      ),
    [graph],
  );

  return { collapsedKeys, setCollapsedKeys, toggleCollapse };
}
