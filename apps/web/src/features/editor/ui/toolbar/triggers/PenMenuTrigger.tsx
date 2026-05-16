import { Pencil } from 'lucide-react'
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { useActiveTool } from '@/features/editor/core/hooks'

// pen sub-tool → path NodeType → NODE_TYPE_ICONS.path (PenTool icon)
// pencil sub-tool → also path, but keeps Pencil to visually distinguish the two sub-tools
const ICONS = { pen: NODE_TYPE_ICONS.path, pencil: Pencil }

/** Renders the active pen sub-tool icon (Pen or Pencil). */
export function PenMenuTrigger() {
  const { activeSubTools } = useActiveTool()
  const sub = (activeSubTools['pen'] ?? 'pen') as keyof typeof ICONS
  const Icon = ICONS[sub] ?? NODE_TYPE_ICONS.path
  return <Icon size={16} />
}
