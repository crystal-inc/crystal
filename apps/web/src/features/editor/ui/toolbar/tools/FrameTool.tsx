import { Frame } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function FrameTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'frame' && (activeSubTools['frame'] ?? 'frame') === 'frame'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => { setSubTool('frame', 'frame'); setTool('frame') }}
      title="Frame (F)"
      label="Frame"
    >
      <Frame size={16} />
    </Toolbar.Button>
  )
}
