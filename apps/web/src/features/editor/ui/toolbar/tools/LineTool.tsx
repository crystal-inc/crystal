import { Minus } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

export function LineTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'line'
  return (
    <Toolbar.Button active={isActive} onClick={() => setSubTool('shapes', 'line')} label="Line" shortcut={SHORTCUT_KEYS['line']}>
      <Minus size={16} />
    </Toolbar.Button>
  )
}
