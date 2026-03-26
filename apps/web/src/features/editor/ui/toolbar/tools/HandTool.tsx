import { Hand } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function HandTool() {
  const { activeTool, activeSubTools, setSubTool } = useTool()
  return (
    <Toolbar.Button
      active={activeTool === 'move' && activeSubTools['move'] === 'hand'}
      onClick={() => setSubTool('move', 'hand')}
      title="Hand (H)"
    >
      <Hand size={16} />
    </Toolbar.Button>
  )
}
