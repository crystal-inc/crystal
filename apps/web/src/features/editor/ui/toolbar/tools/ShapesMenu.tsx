import type React from 'react'
import { useCallback, useMemo } from 'react'
import { Square, Circle, Minus, ArrowUpRight, ImageIcon } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { openImagePicker } from '@/features/editor/shared/utils/imagePicker'
import { Toolbar, type ToolbarMenuItem } from '../index'

const SUB_TOOLS: { id: string; label: string; icon: React.ComponentType<{ size?: number }>; shortcut?: string[]; action?: boolean }[] = [
  { id: 'rectangle', label: 'Rectangle', icon: Square, shortcut: ['R'] },
  { id: 'ellipse', label: 'Ellipse', icon: Circle, shortcut: ['O'] },
  { id: 'line', label: 'Line', icon: Minus, shortcut: ['L'] },
  { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { id: 'image', label: 'Image', icon: ImageIcon, shortcut: ['ctrl', 'shift', 'K'], action: true },
]

export function ShapesMenu() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()

  const isActive = activeTool === 'shapes'
  const activeSubToolId = activeSubTools['shapes'] ?? 'rectangle'

  const activeSubTool = SUB_TOOLS.find((s) => s.id === activeSubToolId) ?? SUB_TOOLS[0]
  const ActiveIcon = activeSubTool.icon

  const items: ToolbarMenuItem[] = useMemo(
    () =>
      SUB_TOOLS.map((sub) => ({
        id: sub.id,
        label: sub.label,
        icon: sub.icon,
        shortcut: sub.shortcut,
        active: activeSubToolId === sub.id,
      })),
    [activeSubToolId],
  )

  const handlePrimaryClick = useCallback(() => {
    setTool('shapes')
  }, [setTool])

  const handleItemSelect = useCallback(
    (id: string) => {
      const sub = SUB_TOOLS.find((s) => s.id === id)
      if (sub && 'action' in sub && sub.action) {
        openImagePicker()
        return
      }
      setSubTool('shapes', id)
      setTool('shapes')
    },
    [setSubTool, setTool],
  )

  return (
    <Toolbar.Menu
      active={isActive}
      onPrimaryClick={handlePrimaryClick}
      items={items}
      onItemSelect={handleItemSelect}
      title={`${activeSubTool.label} (R)`}
    >
      <ActiveIcon size={16} />
    </Toolbar.Menu>
  )
}
