import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { useActiveTool } from '@/features/editor/core/hooks'

const ICONS = {
  rectangle: NODE_TYPE_ICONS.rect,
  ellipse: NODE_TYPE_ICONS.ellipse,
  line: NODE_TYPE_ICONS.line,
  arrow: NODE_TYPE_ICONS.arrow,
  image: NODE_TYPE_ICONS.image,
}

/** Renders the active shape sub-tool icon for the menu trigger. */
export function ShapeMenuTrigger() {
  const { activeSubTools } = useActiveTool()
  const sub = (activeSubTools['shapes'] ?? 'rectangle') as keyof typeof ICONS
  const Icon = ICONS[sub] ?? NODE_TYPE_ICONS.rect
  return <Icon size={16} />
}
