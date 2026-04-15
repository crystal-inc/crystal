import { Type } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '../index'

export function TextTool() {
  const { activeTool, setTool } = useActiveTool()
  return (
    <Toolbar.Button active={activeTool === 'text'} onClick={() => setTool('text')} title="Text (T)" label="Text">
      <Type size={16} />
    </Toolbar.Button>
  )
}
