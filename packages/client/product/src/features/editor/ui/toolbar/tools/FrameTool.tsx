import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

export function FrameTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive = activeTool === 'frame' && (activeSubTools['frame'] ?? 'frame') === 'frame'
  const Icon = NODE_TYPE_ICONS.frame
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('frame', 'frame')}
      title="Frame (F)"
      label="Frame"
      shortcut={SHORTCUT_KEYS['frame']}
    >
      <Icon size={16} />
    </Toolbar.Button>
  )
}
