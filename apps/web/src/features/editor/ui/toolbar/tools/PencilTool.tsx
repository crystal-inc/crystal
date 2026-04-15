import { Pencil } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

/** Toolbar button for pencil (freehand) sub-tool. */
export function PencilTool() {
  const { activeTool, activeSubTools, setSubTool } = useActiveTool()
  const isActive = activeTool === 'pen' && activeSubTools['pen'] === 'pencil'
  return (
    <Toolbar.Button
      active={isActive}
      onClick={() => setSubTool('pen', 'pencil')}
      title="Pencil (⇧P)"
      label="Pencil"
      shortcut={SHORTCUT_KEYS['pencil']}
    >
      <Pencil size={16} />
    </Toolbar.Button>
  )
}
