import { MousePointer2, Hand } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'

const ICONS: Record<string, typeof MousePointer2> = { move: MousePointer2, hand: Hand }

/** Renders the active move/hand sub-tool icon for the menu trigger. */
export function MoveMenuTrigger() {
  const { activeSubTools } = useActiveTool()
  const Icon = ICONS[activeSubTools['move'] ?? 'move'] ?? MousePointer2
  return <Icon size={16} />
}
