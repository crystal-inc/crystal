import { ChevronDown } from 'lucide-react'
import { useSelection } from '@/features/editor/core/hooks/useSelection'
import { useSceneActions } from '@/features/editor/core/hooks/useScene'
import { useLayersContext } from '../context/LayersContext'

const TYPE_ICONS: Record<string, string> = {
  frame: '⊞',
  rect: '□',
  ellipse: '○',
  text: 'T',
  line: '—',
  arrow: '→',
}

export interface LayersRowProps {
  nodeId: string
  depth: number
  isDropTarget?: boolean
}

/** Single layer row with selection, hover, collapse toggle, and depth indent. */
export function LayersRow({ nodeId, depth, isDropTarget }: LayersRowProps) {
  const { selectedIds, select, toggleSelect, setHovered } = useSelection()
  const { getNode } = useSceneActions()
  const {
    state: { collapsedIds },
    actions: { toggleCollapse },
  } = useLayersContext()

  const node = getNode(nodeId)
  const nodeName = node?.name
  const nodeType = node?.type ?? ''
  const hasChildren = (node?.components.children?.childrenIds ?? []).length > 0
  const isVisible = node?.components.appearance.visible ?? true
  const isCollapsed = collapsedIds.has(nodeId)
  const isSelected = selectedIds.has(nodeId)

  const handleClick = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      toggleSelect(nodeId)
    } else {
      select(nodeId)
    }
  }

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
          onClick={(e) => {
            e.stopPropagation()
            toggleCollapse(nodeId)
          }}
        >
          <ChevronDown
            size={9}
            className={`text-foreground-muted transition-transform duration-150 ${isCollapsed ? '-rotate-90' : ''}`}
          />
        </span>
      ) : (
        <span className="w-3.5 h-3.5 shrink-0" />
      )}
      <span
        className={`shrink-0 text-[10px] ${isSelected ? 'text-primary' : 'text-foreground-muted'}`}
      >
        {TYPE_ICONS[nodeType] ?? '?'}
      </span>
      <span className="truncate">{nodeName}</span>
    </button>
  )
}
