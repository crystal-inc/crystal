import { useState, useCallback, useEffect, useRef } from 'react'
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
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }, [])

  // Seed-once per graph: collapse all parents so only roots show on first load.
  // The graph hydrates asynchronously, so `graph` identity can be set BEFORE its
  // nodes exist — the first run then sees an empty map. We key the effect on
  // `structuralVersion` (which bumps only on add/remove/reparent — exactly the
  // hydration/shape signal), so it re-fires as nodes hydrate without re-running
  // on every scene mutation. The `seededGraphRef` guard ensures we seed exactly
  // once per graph (the first non-empty run) and never re-collapse after the
  // user has expanded rows. On page switch `graph` re-points and we re-seed for
  // the new page.
  const graph = useSceneStore((s) => s.graph)
  const structuralVersion = useSceneStore((s) => s.structuralVersion)
  const seededGraphRef = useRef<SceneGraph | null>(null)
  useEffect(() => {
    if (!graph) return
    if (seededGraphRef.current === graph) return
    const nodes = graph.getAllNodes()
    if (nodes.size === 0) return
    setCollapsedIds(computeInitialCollapsedIds(nodes))
    seededGraphRef.current = graph
  }, [graph, structuralVersion])

  return { collapsedIds, setCollapsedIds, toggleCollapse }
}
