import { ArrowUpRight } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '../index'

export function ArrowTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'arrow'
  return (
    <Toolbar.Button active={isActive} onClick={() => setSubTool('shapes', 'arrow')} label="Arrow">
      <ArrowUpRight size={16} />
    </Toolbar.Button>
  )
}
