import { memo } from 'react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { LayersRow } from './Row';

export interface LayersDragRowProps {
  nodeId: string;
  depth: number;
  hasChildren: boolean;
  isDropTarget?: boolean;
  insertLineBefore?: boolean;
  insertLineAfter?: boolean;
}

/**
 * Memo'd, scalar-props façade so the layer tree skips re-rendering
 * untouched rows on every drag tick. Composes the shared `DraggableRow`
 * (drag wiring + drop-line) with a `LayersRow` body.
 */
export const LayersDragRow = memo(function LayersDragRow({
  nodeId,
  depth,
  hasChildren,
  isDropTarget,
  insertLineBefore,
  insertLineAfter,
}: LayersDragRowProps) {
  const node = useSceneNode(nodeId);
  if (!node) return null;

  return (
    <DraggableRow
      id={nodeId}
      dataAttribute='data-layer-id'
      depth={depth}
      insertLineBefore={insertLineBefore}
      insertLineAfter={insertLineAfter}
    >
      <LayersRow
        target={nodeSceneTarget(nodeId)}
        node={node}
        depth={depth}
        hasChildren={hasChildren}
        isDropTarget={isDropTarget}
      />
    </DraggableRow>
  );
});
