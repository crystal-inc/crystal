import { Pen } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

/** Toolbar button for pen (bezier) sub-tool. */
export function PenTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive = activeTool === 'pen' && (activeSubTools['pen'] ?? 'pen') === 'pen'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('pen', 'pen')}
      title="Pen (P)"
      label="Pen"
      shortcut={SHORTCUT_KEYS['pen']}
    >
      <Pen size={16} />
    </Toolbar.Button>
  )
}
