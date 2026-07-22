import { memo } from 'react'
import { DraggableRow } from '@/shared/components/DraggableRow'
import { LayersRow } from './Row'

export interface LayersDragRowProps {
  nodeId: string
  depth: number
  isDropTarget?: boolean
  insertLineBefore?: boolean
  insertLineAfter?: boolean
}

/**
 * Memo'd, scalar-props façade so the layer tree skips re-rendering
 * untouched rows on every drag tick. Composes the shared `DraggableRow`
 * (drag wiring + drop-line) with a `LayersRow` body.
 */
export const LayersDragRow = memo(function LayersDragRow({
  nodeId,
  depth,
  isDropTarget,
  insertLineBefore,
  insertLineAfter,
}: LayersDragRowProps) {
  return (
    <DraggableRow
      id={nodeId}
      dataAttribute="data-layer-id"
      depth={depth}
      insertLineBefore={insertLineBefore}
      insertLineAfter={insertLineAfter}
    >
      <LayersRow nodeId={nodeId} depth={depth} isDropTarget={isDropTarget} />
    </DraggableRow>
  )
})
