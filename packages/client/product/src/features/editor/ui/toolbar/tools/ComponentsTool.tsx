import { LayoutGrid } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '../index'

export function ComponentsTool() {
  const { activeTool, setTool } = useActiveTool()
  return (
    <Toolbar.Button active={activeTool === 'components'} onClick={() => setTool('components')} title="Components" label="Components">
      <LayoutGrid size={16} />
    </Toolbar.Button>
  )
}
