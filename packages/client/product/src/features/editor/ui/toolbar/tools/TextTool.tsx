import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons'
import { useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '../index'

export function TextTool() {
  const { activeTool, setTool } = useActiveTool()
  const Icon = NODE_TYPE_ICONS.text
  return (
    <Toolbar.Button active={activeTool === 'text'} onClick={() => setTool('text')} title="Text (T)" label="Text">
      <Icon size={16} />
    </Toolbar.Button>
  )
}
