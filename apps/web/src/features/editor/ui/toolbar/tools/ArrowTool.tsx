import { ArrowUpRight } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function ArrowTool() {
  const { activeTool, activeSubTools, setSubTool } = useTool()
  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'arrow'
  return (
    <Toolbar.Button active={isActive} onClick={() => setSubTool('shapes', 'arrow')} label="Arrow">
      <ArrowUpRight size={16} />
    </Toolbar.Button>
  )
}
