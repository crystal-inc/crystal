import { ChevronDown, Square, Circle, Type, Minus, ArrowRight, LayoutGrid, Group, Component, Diamond, Scissors, type LucideIcon, type LucideProps } from 'lucide-react';
import { useSceneActions } from '@/features/editor/core/hooks'
import { requireGraph } from '@/features/editor/core/stores/scene'
import { useSelectionStore } from '@/features/editor/core/stores/selection'
import { useLayersContext } from '../context/LayersContext'
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { resolveChildrenIds } from '@repo/engine/scene'

const TYPE_ICONS: Record<string, LucideIcon> = {
  frame: LayoutGrid,
  section: Group,
  rect: Square,
  ellipse: Circle,
  text: Type,
  line: Minus,
  arrow: ArrowRight,
  slice: Scissors,
}

interface NodeIcon {
  icon: LucideIcon
  props?: Partial<LucideProps>
}

function getNodeIcon(nodeType: string, node: BaseNode | undefined): NodeIcon {
  if (node && hasComponent(node, 'instance')) return { icon: Diamond }
  if (node && hasComponent(node, 'componentSet')) return { icon: Component }
  if (node && hasComponent(node, 'component')) return { icon: Diamond, props: { fill: 'currentColor' } }
  return { icon: TYPE_ICONS[nodeType] ?? Square }
}

export interface LayersRowProps {
  nodeId: string
  depth: number
  isDropTarget?: boolean
}

/** Single layer row with selection, hover, collapse toggle, and depth indent. */
export function LayersRow({ nodeId, depth, isDropTarget }: LayersRowProps) {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const select = useSelectionStore((s) => s.select);
  const toggleSelect = useSelectionStore((s) => s.toggleSelect);
  const setHovered = useSelectionStore((s) => s.setHovered);
  const { getNode } = useSceneActions()
  const {
    state: { collapsedIds },
    actions: { toggleCollapse },
  } = useLayersContext()

  const node = getNode(nodeId)
  const nodeName = node?.name
  const nodeType = node?.type ?? ''
  const hasChildren = node ? resolveChildrenIds(requireGraph(), node).length > 0 : false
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
            ? 'bg-primary/8 text-primary font-medium'
            : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'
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
      {(() => {
        const { icon: Icon, props: iconProps } = getNodeIcon(nodeType, node)
        return (
          <span className={`shrink-0 ${isSelected ? 'text-primary/60' : 'text-foreground-muted'}`}>
            <Icon size={12} {...iconProps} />
          </span>
        )
      })()}
      <span className="truncate">{nodeName}</span>
    </button>
  )
}
