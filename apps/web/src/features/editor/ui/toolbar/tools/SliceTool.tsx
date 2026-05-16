import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '../index'

export function SliceTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive = activeTool === 'frame' && activeSubTools['frame'] === 'slice'
  const Icon = NODE_TYPE_ICONS.slice
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('frame', 'slice')}
      title="Slice"
      label="Slice"
    >
      <Icon size={16} />
    </Toolbar.Button>
  )
}
