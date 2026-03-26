import { Frame } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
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
      shortcut={SHORTCUT_KEYS['frame']}
    >
      <Frame size={16} />
    </Toolbar.Button>
  )
}
