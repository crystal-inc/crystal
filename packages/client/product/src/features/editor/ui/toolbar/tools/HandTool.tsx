import { Hand } from '@repo/ui-kit/icons'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

export function HandTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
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
