import { Scissors } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function SliceTool() {
  const { activeTool, activeSubTools, setSubTool } = useTool()
  const isActive = activeTool === 'frame' && activeSubTools['frame'] === 'slice'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('frame', 'slice')}
      title="Slice"
      label="Slice"
    >
      <Scissors size={16} />
    </Toolbar.Button>
  )
}
