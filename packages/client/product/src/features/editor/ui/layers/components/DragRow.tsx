import { memo } from 'react';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { layerRowIndent } from '../layerRowMetrics';
import { LayersRow } from './Row';

export interface LayersDragRowProps {
  nodeId: string;
  node: BaseNode;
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
  node,
  depth,
  hasChildren,
  isDropTarget,
  insertLineBefore,
  insertLineAfter,
}: LayersDragRowProps) {
  return (
    <DraggableRow
      id={nodeId}
      dataAttribute='data-layer-id'
      indent={layerRowIndent(depth)}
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
