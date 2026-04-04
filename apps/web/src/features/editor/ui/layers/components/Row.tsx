import { ChevronDown, Square, Circle, Type, Minus, ArrowRight, LayoutGrid } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useSelection, useSceneActions } from '@/features/editor/core/hooks'
import { useLayersContext } from '../context/LayersContext'

const TYPE_ICONS: Record<string, LucideIcon> = {
  frame: LayoutGrid,
  rect: Square,
  ellipse: Circle,
  text: Type,
  line: Minus,
  arrow: ArrowRight,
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
      className={`flex items-center gap-1.5 w-full text-left py-1.5 px-2 rounded-lg cursor-pointer transition-all duration-150 text-[11px] ${
        isDropTarget
          ? 'ring-1 ring-inset ring-primary bg-primary/8 text-primary'
          : isSelected
            ? 'text-foreground font-medium'
            : 'text-foreground-secondary hover:text-foreground'
      } ${!isVisible ? 'opacity-50' : ''}`}
      style={{
        paddingLeft: `${depth * 16 + 8}px`,
        ...(isSelected && !isDropTarget ? { background: 'rgba(0,0,0,0.05)' } : {}),
      }}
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
      {(() => {
        const Icon = TYPE_ICONS[nodeType]
        return (
          <span className={`shrink-0 ${isSelected ? 'text-foreground-secondary' : 'text-foreground-muted'}`}>
            {Icon ? <Icon size={12} /> : <span className="text-[10px]">?</span>}
          </span>
        )
      })()}
      <span className="truncate">{nodeName}</span>
    </button>
  )
}
