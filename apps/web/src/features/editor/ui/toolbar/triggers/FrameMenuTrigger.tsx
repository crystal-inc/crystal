import { Frame, Scissors } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'

const ICONS: Record<string, typeof Frame> = { frame: Frame, slice: Scissors }

export function FrameMenuTrigger() {
  const { activeSubTools } = useTool()
  const Icon = ICONS[activeSubTools['frame'] ?? 'frame'] ?? Frame
  return <Icon size={16} />
}
