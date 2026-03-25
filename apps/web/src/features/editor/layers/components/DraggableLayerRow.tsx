import { useDraggable } from '@repo/ui-kit/list/drag';
import LayerRow from './LayerRow';

interface DraggableLayerRowProps {
  nodeId: string;
  nodeType: string;
  hasChildren: boolean;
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
  nodeId,
  nodeType,
  hasChildren,
  depth,
  isCollapsed,
  onToggleCollapse,
  isDropTarget,
  insertLineBefore,
  insertLineAfter,
}: DraggableLayerRowProps) {
  const { ref, isDragging, isGroupMember } = useDraggable(nodeId);

  return (
    <div
      ref={ref}
      data-layer-id={nodeId}
      className={`relative ${isDragging || isGroupMember ? 'opacity-40' : ''}`}
    >
      {insertLineBefore && <DropLine depth={depth} position="top" />}
      <LayerRow
        nodeId={nodeId}
        nodeType={nodeType}
        hasChildren={hasChildren}
        depth={depth}
        isCollapsed={isCollapsed}
        onToggleCollapse={onToggleCollapse}
        isDropTarget={isDropTarget}
      />
      {insertLineAfter && <DropLine depth={depth} position="bottom" />}
    </div>
  );
}
