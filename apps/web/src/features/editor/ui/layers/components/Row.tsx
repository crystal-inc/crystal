import { ChevronDown } from 'lucide-react'
import { useSelection, useSceneActions } from '@/features/editor/core/hooks'
import { useLayersContext } from '../context/LayersContext'
import { hasComponent } from '@repo/engine/nodes'
import type { BaseNode } from '@repo/engine/nodes'

const TYPE_ICONS: Record<string, string> = {
  frame: '⊞',
  rect: '□',
  ellipse: '○',
  text: 'T',
  line: '—',
  arrow: '→',
}

function getNodeIcon(
  nodeType: string,
  node: BaseNode | undefined,
  getAncestors: (id: string) => BaseNode[],
): string {
  if (!node) return TYPE_ICONS[nodeType] ?? '?'
  if (hasComponent(node, 'instance')) return '◇'
  if (hasComponent(node, 'component')) {
    const ancestors = getAncestors(node.id)
    const isNested = ancestors.some((a) => hasComponent(a, 'component'))
    return isNested ? '◈' : '◆'
  }
  return TYPE_ICONS[nodeType] ?? '?'
}

export interface LayersRowProps {
  nodeId: string
  depth: number
  isDropTarget?: boolean
}

/** Single layer row with selection, hover, collapse toggle, and depth indent. */
export function LayersRow({ nodeId, depth, isDropTarget }: LayersRowProps) {
  const { selectedIds, select, toggleSelect, setHovered } = useSelection()
  const { getNode, getAncestors } = useSceneActions()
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
        {getNodeIcon(nodeType, node, getAncestors)}
      </span>
      <span className="truncate">{nodeName}</span>
    </button>
  )
}
