import { Minus } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { Toolbar } from '../index'

export function LineTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'line'
  return (
    <Toolbar.Button active={isActive} onClick={() => { setSubTool('shapes', 'line'); setTool('shapes') }} label="Line" shortcut={SHORTCUT_KEYS['line']}>
      <Minus size={16} />
    </Toolbar.Button>
  )
}
