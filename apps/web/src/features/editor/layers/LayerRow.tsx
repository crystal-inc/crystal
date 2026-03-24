import { ChevronDown } from 'lucide-react';
import { useSelectionStore } from '@/features/editor/scene/stores/selection';
import type { BaseNode } from '@repo/engine/nodes';

const TYPE_ICONS: Record<string, string> = {
  frame: '⊞',
  rect: '□',
  ellipse: '○',
  text: 'T',
  line: '—',
  arrow: '→',
};

interface LayerRowProps {
  node: BaseNode;
  depth: number;
  isCollapsed: boolean;
  onToggleCollapse: (id: string) => void;
  isDropTarget?: boolean;
}

export default function LayerRow({ node, depth, isCollapsed, onToggleCollapse, isDropTarget }: LayerRowProps) {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const select = useSelectionStore((s) => s.select);
  const toggleSelect = useSelectionStore((s) => s.toggleSelect);
  const setHovered = useSelectionStore((s) => s.setHovered);

  const isSelected = selectedIds.has(node.id);
  const hasChildren = (node.components.children?.childrenIds ?? []).length > 0;

  const handleClick = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      toggleSelect(node.id);
    } else {
      select(node.id);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      onMouseEnter={() => setHovered(node.id)}
      onMouseLeave={() => setHovered(null)}
      className={`flex items-center gap-1.5 w-full text-left py-1 px-2 rounded-md cursor-pointer transition-colors text-[11px] ${
        isDropTarget
          ? 'ring-1 ring-inset ring-primary bg-primary/10 text-primary'
          : isSelected
            ? 'bg-primary/8 text-primary'
            : 'text-foreground-secondary hover:bg-surface-hover'
      } ${!node.components.appearance.visible ? 'opacity-50' : ''}`}
      style={{ paddingLeft: `${depth * 16 + 8}px` }}
    >
      {hasChildren ? (
        <span
          className="flex items-center justify-center w-3.5 h-3.5 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onToggleCollapse(node.id); }}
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
        {TYPE_ICONS[node.type] ?? '?'}
      </span>
      <span className="truncate">{node.name}</span>
    </button>
  );
}
