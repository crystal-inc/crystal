import { MousePointer2 } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { Toolbar } from '../index'

export function MoveTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'move' && (activeSubTools['move'] ?? 'move') === 'move'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => { setSubTool('move', 'move'); setTool('move') }}
      title="Move (V)"
      label="Move"
      shortcut={SHORTCUT_KEYS['move']}
    >
      <MousePointer2 size={16} />
    </Toolbar.Button>
  )
}
