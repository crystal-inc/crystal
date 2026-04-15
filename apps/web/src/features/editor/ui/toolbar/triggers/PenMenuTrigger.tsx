import { Pen, Pencil } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'

const ICONS: Record<string, typeof Pen> = { pen: Pen, pencil: Pencil }

/** Renders the active pen sub-tool icon (Pen or Pencil). */
export function PenMenuTrigger() {
  const { activeSubTools } = useActiveTool()
  const Icon = ICONS[activeSubTools['pen'] ?? 'pen'] ?? Pen
  return <Icon size={16} />
}
