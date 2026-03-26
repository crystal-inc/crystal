import { MousePointer2 } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function MoveTool() {
  const { activeTool, activeSubTools, setSubTool } = useTool()
  return (
    <Toolbar.Button
      active={activeTool === 'move' && activeSubTools['move'] === 'move'}
      onClick={() => setSubTool('move', 'move')}
      title="Move (V)"
    >
      <MousePointer2 size={16} />
    </Toolbar.Button>
  )
}
