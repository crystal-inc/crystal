import { Frame } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function FrameTool() {
  const { activeTool, setTool } = useTool()
  return (
    <Toolbar.Button active={activeTool === 'frame'} onClick={() => setTool('frame')} title="Frame (F)">
      <Frame size={16} />
    </Toolbar.Button>
  )
}
