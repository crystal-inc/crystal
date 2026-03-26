import { Square } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { Toolbar } from '../index'

export function RectangleTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'shapes' && (activeSubTools['shapes'] ?? 'rectangle') === 'rectangle'
  return (
    <Toolbar.Button active={isActive} onClick={() => { setSubTool('shapes', 'rectangle'); setTool('shapes') }} label="Rectangle" shortcut={SHORTCUT_KEYS['rectangle']}>
      <Square size={16} />
    </Toolbar.Button>
  )
}
