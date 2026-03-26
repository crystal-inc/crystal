import { Pen } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function PenTool() {
  const { activeTool, setTool } = useTool()
  return (
    <Toolbar.Button active={activeTool === 'pen'} onClick={() => setTool('pen')} title="Pen (P)" label="Pen">
      <Pen size={16} />
    </Toolbar.Button>
  )
}
