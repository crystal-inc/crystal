import { useMemo } from 'react'
import { DragProvider } from '@repo/ui-kit/list/drag'
import { resolveChildrenIds } from '@repo/engine/scene'
import { useSceneWithStructure } from '@/features/editor/core/hooks'
import { useSceneStore } from '@/features/editor/core/stores/scene'
import { useLayersContext } from '../context/LayersContext'
import { useLayerDrag } from '../hooks/useLayerDrag'
import { LayersDragRow } from './DragRow'
import type { BaseNode } from '@repo/engine/nodes'
import type { SceneGraph } from '@repo/engine/scene'

type FlatItem = { id: string; depth: number }

function buildFlatItems(
  rootIds: readonly string[],
  nodes: ReadonlyMap<string, BaseNode>,
  collapsed: Set<string>,
  graph: SceneGraph,
): FlatItem[] {
  const items: FlatItem[] = []
  const stack: { id: string; depth: number }[] = []

  for (let i = 0; i < rootIds.length; i++) stack.push({ id: rootIds[i]!, depth: 0 })

  while (stack.length > 0) {
    const { id, depth } = stack.pop()!
    items.push({ id, depth })
    const node = nodes.get(id)
    const childrenIds = node ? resolveChildrenIds(graph, node) : []
    if (childrenIds.length > 0 && !collapsed.has(id)) {
      for (let i = 0; i < childrenIds.length; i++) stack.push({ id: childrenIds[i]!, depth: depth + 1 })
    }
  }

  return items
}

/** Flat-list layer tree with drag-and-drop reordering. */
export function LayersTree() {
  const {
    state: { collapsedIds },
    actions: { setCollapsedIds },
  } = useLayersContext()
  const { getRootIds, getAllNodes, structuralVersion } = useSceneWithStructure()
  const graph = useSceneStore((s) => s.graph)

  const rootIds = getRootIds()
  const allNodes = getAllNodes()

  const { intent, handleDragEnd, getDragGroup, handleDragStart } = useLayerDrag(setCollapsedIds)

  const flatItems = useMemo(
    () => buildFlatItems(rootIds, allNodes, collapsedIds, graph),
    [structuralVersion, collapsedIds],
  )

  if (rootIds.length === 0) {
    return (
      <div className="px-4 py-2">
        <span className="text-[11px] text-foreground-muted">No layers</span>
      </div>
    )
  }

  return (
    <DragProvider
      getDragGroup={getDragGroup}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="flex flex-col gap-0.5">
        {flatItems.map(({ id, depth }, index) => {
          const node = allNodes.get(id)
          if (!node) return null

          const isIntoFrame = intent?.type === 'into' && intent.frameId === id
          const insertLineBefore = intent?.type === 'before' && intent.targetId === id
          const insertLineAfter = intent?.type === 'after' && intent.targetId === id

          const prevId = flatItems[index - 1]?.id
          const isFirstChildOfTargetFrame =
            intent?.type === 'into' &&
            node.parentId === intent.frameId &&
            prevId === intent.frameId

          return (
            <LayersDragRow
              key={id}
              nodeId={id}
              depth={depth}
              isDropTarget={isIntoFrame}
              insertLineBefore={insertLineBefore || isFirstChildOfTargetFrame}
              insertLineAfter={insertLineAfter}
            />
          )
        })}
      </div>
    </DragProvider>
  )
}
