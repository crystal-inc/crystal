import { useState, useCallback } from 'react'
import type { BaseNode } from '@repo/engine/nodes'
import type { SceneGraph } from '@repo/engine/scene'
import { useSceneStore } from '@/features/editor/core/stores/scene'

/**
 * Every node id that is a parent of at least one other node. Collapsing all of
 * them leaves only depth-0 roots visible in the tree (deeper rows stay hidden
 * until the user expands an ancestor).
 */
export function computeInitialCollapsedIds(
  nodes: ReadonlyMap<string, BaseNode>,
): Set<string> {
  const parents = new Set<string>()
  for (const node of nodes.values()) {
    if (node.parentId) parents.add(node.parentId)
  }
  return parents
}

/** Manages the set of collapsed layer node IDs. Seeds "only roots visible"
 *  once per page (when the graph first has nodes). */
export function useLayerCollapse() {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set())

  const toggleCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // Seed-once per graph: collapse all parents so only roots show on first load.
  // The graph hydrates asynchronously, so `graph` identity can be set BEFORE its
  // nodes exist — the first non-empty pass is what seeds. No effect: the seeding
  // is done by ADJUSTING STATE DURING RENDER when the graph changes (React's
  // documented alternative to a sync effect), guarded by `seededGraph` so it
  // runs exactly once per graph and never re-collapses after the user expands a
  // row.
  const graph = useSceneStore((s) => s.graph)
  // Subscribe to structuralVersion (bumps on add/remove/reparent) purely to
  // drive the re-render that re-runs the seeding check below as nodes hydrate /
  // on page switch — the value itself is unused.
  useSceneStore((s) => s.structuralVersion)
  const [seededGraph, setSeededGraph] = useState<SceneGraph | null>(null)
  if (graph && graph !== seededGraph) {
    const nodes = graph.getAllNodes()
    if (nodes.size > 0) {
      setSeededGraph(graph)
      setCollapsedIds(computeInitialCollapsedIds(nodes))
    }
  }

  return { collapsedIds, setCollapsedIds, toggleCollapse }
}
