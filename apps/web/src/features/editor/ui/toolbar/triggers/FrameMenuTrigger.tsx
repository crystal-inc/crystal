import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { useActiveTool } from '@/features/editor/core/hooks'

const ICONS = { frame: NODE_TYPE_ICONS.frame, slice: NODE_TYPE_ICONS.slice }

/** Renders the active frame/slice sub-tool icon for the menu trigger. */
export function FrameMenuTrigger() {
  const { activeSubTools } = useActiveTool()
  const sub = (activeSubTools['frame'] ?? 'frame') as keyof typeof ICONS
  const Icon = ICONS[sub] ?? NODE_TYPE_ICONS.frame
  return <Icon size={16} />
}
