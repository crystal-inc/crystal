import { useDraggable } from '@repo/ui-kit/list/drag';
import LayerRow from './LayerRow';
import type { SceneNode } from '@repo/engine/nodes';

interface Props {
  node: SceneNode;
  depth: number;
  isCollapsed: boolean;
  onToggleCollapse: (id: string) => void;
  isDropTarget: boolean;
  insertLineBefore: boolean;
  insertLineAfter: boolean;
}

function DropLine({ depth, position }: { depth: number; position: 'top' | 'bottom' }) {
  const left = depth * 16 + 8;
  return (
    <div
      className={`absolute left-0 right-0 h-0.5 pointer-events-none ${position === 'top' ? '-top-px' : '-bottom-px'}`}
      style={{ marginLeft: left, marginRight: '8px' }}
    >
      <div className="absolute inset-0 bg-primary rounded-full" />
      <div className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full border-2 border-primary bg-transparent" />
    </div>
  );
}

export default function DraggableLayerRow({
  node,
  depth,
  isCollapsed,
  onToggleCollapse,
  isDropTarget,
  insertLineBefore,
  insertLineAfter,
}: Props) {
  const { ref, isDragging, isGroupMember } = useDraggable(node.id);

  return (
    <div
      ref={ref}
      data-layer-id={node.id}
      className={`relative ${isDragging || isGroupMember ? 'opacity-40' : ''}`}
    >
      {insertLineBefore && <DropLine depth={depth} position="top" />}
      <LayerRow
        node={node}
        depth={depth}
        isCollapsed={isCollapsed}
        onToggleCollapse={onToggleCollapse}
        isDropTarget={isDropTarget}
      />
      {insertLineAfter && <DropLine depth={depth} position="bottom" />}
    </div>
  );
}
