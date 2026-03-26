import { Hand } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { Toolbar } from '../index'

export function HandTool() {
  const { activeTool, activeSubTools, setSubTool } = useTool()
  const isActive = activeTool === 'move' && activeSubTools['move'] === 'hand'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('move', 'hand')}
      title="Hand (H)"
      label="Hand"
      shortcut={SHORTCUT_KEYS['hand']}
    >
      <Hand size={16} />
    </Toolbar.Button>
  )
}
