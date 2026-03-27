import { Pen } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { Toolbar } from '../index'

/** Toolbar button for pen (bezier) sub-tool. */
export function PenTool() {
  const { activeTool, activeSubTools, setSubTool } = useTool()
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
