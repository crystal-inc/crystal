import { Circle } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { Toolbar } from '../index'

export function EllipseTool() {
  const { activeTool, activeSubTools, setSubTool } = useTool()
  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'ellipse'
  return (
    <Toolbar.Button active={isActive} onClick={() => setSubTool('shapes', 'ellipse')} label="Ellipse" shortcut={SHORTCUT_KEYS['ellipse']}>
      <Circle size={16} />
    </Toolbar.Button>
  )
}
