import { Pen } from '@repo/ui-kit/icons'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

/** Toolbar button for pen (bezier) sub-tool.
 * Uses Pen directly rather than NODE_TYPE_ICONS.path (PenTool): both pen and pencil
 * sub-tools produce path nodes, so they must have distinct icons. Pen/Pencil are the
 * natural differentiation for bezier vs freehand variants.
 */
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
