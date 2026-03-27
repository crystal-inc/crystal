import { Pencil } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { Toolbar } from '../index'

/** Toolbar button for pencil (freehand) sub-tool. */
export function PencilTool() {
  const { activeTool, activeSubTools, setSubTool } = useTool()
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
