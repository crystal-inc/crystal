import { useActiveTool } from '@/features/editor/core/hooks'
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { Toolbar } from '../index'

export function SectionTool() {
  const { activeTool, setTool } = useActiveTool()
  const isActive = activeTool === 'section'
  const Icon = NODE_TYPE_ICONS.section
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setTool('section')}
      title="Section"
      label="Section"
    >
      <Icon size={16} />
    </Toolbar.Button>
  )
}
