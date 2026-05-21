import { ChevronDown, Square, Component, Diamond, type LucideIcon, type LucideProps } from 'lucide-react';
import { useSceneActions } from '@/features/editor/core/hooks'
import { focusNodes } from '@/features/editor/core/operations/interactive'
import { requireGraph } from '@/features/editor/core/stores/scene'
import { useSelectionStore } from '@/features/editor/core/stores/selection'
import { useLayersContext } from '../context/LayersContext'
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { resolveChildrenIds } from '@repo/engine/scene'
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'

interface NodeIcon {
  icon: LucideIcon
  props?: Partial<LucideProps>
}

function getNodeIcon(node: BaseNode | undefined): NodeIcon {
  if (!node) return { icon: Square }
  if (hasComponent(node, 'instance')) return { icon: Diamond }
  if (hasComponent(node, 'componentSet')) return { icon: Component }
  if (hasComponent(node, 'component')) return { icon: Diamond, props: { fill: 'currentColor' } }
  return { icon: NODE_TYPE_ICONS[node.type] ?? Square }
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
      className={`flex items-center gap-1.5 w-full text-left h-7 pr-3 rounded-md cursor-pointer transition-colors text-[11px] text-foreground ${
        isDropTarget
          ? 'ring-1 ring-inset ring-primary bg-primary/8 text-primary'
          : isSelected
            ? ''
            : 'hover:bg-foreground/4'
      } ${!isVisible ? 'opacity-50' : ''}`}
      style={{
        paddingLeft: `${depth * 16 + 12}px`,
        ...(isSelected && !isDropTarget
          ? { background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }
          : null),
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
            className={`transition-transform duration-150 ${isSelected ? '' : 'text-foreground-muted'} ${isCollapsed ? '-rotate-90' : ''}`}
          />
        </span>
      ) : (
        <span className="w-3.5 h-3.5 shrink-0" />
      )}
      {(() => {
        const { icon: Icon, props: iconProps } = getNodeIcon(node)
        return (
          <span
            className={`shrink-0 ${isSelected ? '' : 'text-foreground-muted'}`}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation()
              focusNodes([nodeId])
            }}
          >
            <Icon size={12} {...iconProps} />
          </span>
        )
      })()}
      <span className="truncate">{nodeName}</span>
    </button>
  )
}
