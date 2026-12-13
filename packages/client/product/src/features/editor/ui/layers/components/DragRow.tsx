import { memo, useMemo } from 'react';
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
  lockedByAncestor?: boolean;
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
  lockedByAncestor,
  insertLineBefore,
  insertLineAfter,
}: LayersDragRowProps) {
  // One address per layer, so a drop-line change does not re-render the body.
  const target = useMemo(() => nodeSceneTarget(nodeId), [nodeId]);
  return (
    <DraggableRow
      id={nodeId}
      dataAttribute='data-layer-id'
      indent={layerRowIndent(depth)}
      insertLineBefore={insertLineBefore}
      insertLineAfter={insertLineAfter}
    >
      <LayersRow
        target={target}
        node={node}
        depth={depth}
        hasChildren={hasChildren}
        isDropTarget={isDropTarget}
        lockedByAncestor={lockedByAncestor}
      />
    </DraggableRow>
  );
});
