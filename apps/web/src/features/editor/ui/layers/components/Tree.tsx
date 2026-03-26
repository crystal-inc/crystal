import { useMemo } from 'react'
import { DragProvider } from '@repo/ui-kit/list/drag'
import { useScene } from '@/features/editor/core/hooks/useScene'
import { useLayersContext } from '../context/LayersContext'
import { useLayerDrag } from '../hooks/useLayerDrag'
import { LayersDragRow } from './DragRow'
import type { BaseNode } from '@repo/engine/nodes'

type FlatItem = { id: string; depth: number }

function buildFlatItems(
  rootIds: readonly string[],
  nodes: ReadonlyMap<string, BaseNode>,
  collapsed: Set<string>,
): FlatItem[] {
  const items: FlatItem[] = []

  const dfs = (ids: readonly string[], depth: number) => {
    for (const id of [...ids].reverse()) {
      items.push({ id, depth })
      const node = nodes.get(id)
      const childrenIds = node?.components.children?.childrenIds ?? []
      if (node && !collapsed.has(id) && childrenIds.length > 0) {
        dfs(childrenIds, depth + 1)
      }
    }
  }

  dfs(rootIds, 0)
  return items
}

/** Flat-list layer tree with drag-and-drop reordering. */
export function LayersTree() {
  const {
    state: { collapsedIds },
    actions: { toggleCollapse, setCollapsedIds },
  } = useLayersContext()
  const { getRootIds, getAllNodes, structuralVersion } = useScene()

  const rootIds = getRootIds()
  const allNodes = getAllNodes()

  const { intent, handleDragEnd, getDragGroup, handleDragStart } = useLayerDrag(setCollapsedIds)

  const flatItems = useMemo(
    () => buildFlatItems(rootIds, allNodes, collapsedIds),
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

          const hasChildren = (node.components.children?.childrenIds ?? []).length > 0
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
              nodeType={node.type}
              hasChildren={hasChildren}
              depth={depth}
              isCollapsed={collapsedIds.has(id)}
              onToggleCollapse={toggleCollapse}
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
