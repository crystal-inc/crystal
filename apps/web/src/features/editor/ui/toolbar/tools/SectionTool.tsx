import { Square } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '../index'

export function SectionTool() {
  const { activeTool, setTool } = useActiveTool()
  const isActive = activeTool === 'section'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setTool('section')}
      title="Section"
      label="Section"
    >
      <Square size={16} />
    </Toolbar.Button>
  )
}
