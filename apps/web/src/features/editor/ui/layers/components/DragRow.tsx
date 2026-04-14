import { memo } from 'react'
import { useDraggable } from '@repo/ui-kit/list/drag'
import { LayersRow } from './Row'
import { DropLine } from './DropLine'

export interface LayersDragRowProps {
  nodeId: string
  depth: number
  isDropTarget?: boolean
  insertLineBefore?: boolean
  insertLineAfter?: boolean
}

/** Draggable wrapper around LayersRow with drop indicator lines. */
export const LayersDragRow = memo(function LayersDragRow({
  nodeId,
  depth,
  isDropTarget,
  insertLineBefore,
  insertLineAfter,
}: LayersDragRowProps) {
  const { ref, isDragging, isGroupMember } = useDraggable(nodeId)

  return (
    <div
      ref={ref}
      data-layer-id={nodeId}
      className={`relative ${isDragging || isGroupMember ? 'opacity-40' : ''}`}
    >
      {insertLineBefore && <DropLine depth={depth} position="top" />}
      <LayersRow nodeId={nodeId} depth={depth} isDropTarget={isDropTarget} />
      {insertLineAfter && <DropLine depth={depth} position="bottom" />}
    </div>
  )
})
