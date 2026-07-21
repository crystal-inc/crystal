import { MousePointer2 } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

export function MoveTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive = activeTool === 'move' && (activeSubTools['move'] ?? 'move') === 'move'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('move', 'move')}
      title="Move (V)"
      label="Move"
      shortcut={SHORTCUT_KEYS['move']}
    >
      <MousePointer2 size={16} />
    </Toolbar.Button>
  )
}
