import { Square } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

export function RectangleTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive = activeTool === 'shapes' && (activeSubTools['shapes'] ?? 'rectangle') === 'rectangle'
  return (
    <Toolbar.Button active={isActive} onClick={() => setSubTool('shapes', 'rectangle')} label="Rectangle" shortcut={SHORTCUT_KEYS['rectangle']}>
      <Square size={16} />
    </Toolbar.Button>
  )
}
