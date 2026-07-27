import { Pencil } from '@repo/ui-kit/icons'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

/** Toolbar button for pencil (freehand) sub-tool.
 * Intentionally uses Pencil rather than NODE_TYPE_ICONS.path (PenTool): both pen and pencil
 * sub-tools produce path nodes, so they must have distinct icons. Pencil is the natural
 * differentiation for the freehand variant.
 */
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
