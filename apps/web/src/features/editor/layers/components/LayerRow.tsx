import { ChevronDown } from 'lucide-react';
import { useSelectionStore } from '@/features/editor/scene/stores/selection';
import { useSceneStore } from '@/features/editor/scene/stores/scene';

const TYPE_ICONS: Record<string, string> = {
  frame: '⊞',
  rect: '□',
  ellipse: '○',
  text: 'T',
  line: '—',
  arrow: '→',
};

interface LayerRowProps {
  nodeId: string;
  nodeType: string;
  hasChildren: boolean;
  depth: number;
  isCollapsed: boolean;
  onToggleCollapse: (id: string) => void;
  isDropTarget?: boolean;
}

export default function LayerRow({ nodeId, nodeType, hasChildren, depth, isCollapsed, onToggleCollapse, isDropTarget }: LayerRowProps) {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const select = useSelectionStore((s) => s.select);
  const toggleSelect = useSelectionStore((s) => s.toggleSelect);
  const setHovered = useSelectionStore((s) => s.setHovered);
  const nodeName = useSceneStore((s) => s.getNode(nodeId)?.name);
  const isVisible = useSceneStore((s) => s.getNode(nodeId)?.components.appearance.visible ?? true);

  const isSelected = selectedIds.has(nodeId);

  const handleClick = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      toggleSelect(nodeId);
    } else {
      select(nodeId);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      onMouseEnter={() => setHovered(nodeId)}
      onMouseLeave={() => setHovered(null)}
      className={`flex items-center gap-1.5 w-full text-left py-1 px-2 rounded-md cursor-pointer transition-colors text-[11px] ${
        isDropTarget
          ? 'ring-1 ring-inset ring-primary bg-primary/10 text-primary'
          : isSelected
            ? 'bg-primary/8 text-primary'
            : 'text-foreground-secondary hover:bg-surface-hover'
      } ${!isVisible ? 'opacity-50' : ''}`}
      style={{ paddingLeft: `${depth * 16 + 8}px` }}
    >
      {hasChildren ? (
        <span
          className="flex items-center justify-center w-3.5 h-3.5 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onToggleCollapse(nodeId); }}
        >
          <ChevronDown
            size={9}
            className={`text-foreground-muted transition-transform duration-150 ${isCollapsed ? '-rotate-90' : ''}`}
          />
        </span>
      ) : (
        <span className="w-3.5 h-3.5 shrink-0" />
      )}
      <span className={`shrink-0 text-[10px] ${isSelected ? 'text-primary' : 'text-foreground-muted'}`}>
        {TYPE_ICONS[nodeType] ?? '?'}
      </span>
      <span className="truncate">{nodeName}</span>
    </button>
  );
}
