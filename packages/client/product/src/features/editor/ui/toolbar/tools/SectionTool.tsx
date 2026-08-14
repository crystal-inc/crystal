import { useActiveTool } from '@/features/editor/core/hooks'
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

export function SectionTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive =
    activeTool === 'frame' && activeSubTools['frame'] === 'section'
  const Icon = NODE_TYPE_ICONS.section
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('frame', 'section')}
      title="Section (⇧S)"
      label="Section"
      shortcut={SHORTCUT_KEYS['section']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  )
}
