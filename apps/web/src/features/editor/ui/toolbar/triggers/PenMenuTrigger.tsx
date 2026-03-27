import { Pen, Pencil } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'

const ICONS: Record<string, typeof Pen> = { pen: Pen, pencil: Pencil }

/** Renders the active pen sub-tool icon (Pen or Pencil). */
export function PenMenuTrigger() {
  const { activeSubTools } = useTool()
  const Icon = ICONS[activeSubTools['pen'] ?? 'pen'] ?? Pen
  return <Icon size={16} />
}
