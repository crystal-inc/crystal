import { LayoutGrid } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function ComponentsTool() {
  const { activeTool, setTool } = useTool()
  return (
    <Toolbar.Button active={activeTool === 'components'} onClick={() => setTool('components')} title="Components" label="Components">
      <LayoutGrid size={16} />
    </Toolbar.Button>
  )
}
