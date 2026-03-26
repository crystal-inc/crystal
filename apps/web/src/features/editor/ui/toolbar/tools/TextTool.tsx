import { Type } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function TextTool() {
  const { activeTool, setTool } = useTool()
  return (
    <Toolbar.Button active={activeTool === 'text'} onClick={() => setTool('text')} title="Text (T)" label="Text">
      <Type size={16} />
    </Toolbar.Button>
  )
}
