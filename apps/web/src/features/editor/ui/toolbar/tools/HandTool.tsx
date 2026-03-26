import { Hand } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function HandTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'move' && activeSubTools['move'] === 'hand'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => { setSubTool('move', 'hand'); setTool('move') }}
      title="Hand (H)"
      label="Hand"
    >
      <Hand size={16} />
    </Toolbar.Button>
  )
}
