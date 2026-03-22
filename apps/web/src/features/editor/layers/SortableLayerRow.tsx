import { useSortable } from '@dnd-kit/react/sortable';
import LayerRow from './LayerRow';
import type { SceneNode } from '@/types/nodes';

interface Props {
  node: SceneNode;
  index: number;
  depth: number;
  isCollapsed: boolean;
  onToggleCollapse: (id: string) => void;
}

export default function SortableLayerRow({ node, index, depth, isCollapsed, onToggleCollapse }: Props) {
  const { ref, isDragSource } = useSortable({ id: node.id, index });

  return (
    <div ref={ref} className={isDragSource ? 'opacity-40' : ''}>
      <LayerRow
        node={node}
        depth={depth}
        isCollapsed={isCollapsed}
        onToggleCollapse={onToggleCollapse}
      />
    </div>
  );
}
