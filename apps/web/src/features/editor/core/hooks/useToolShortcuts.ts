import { useKeyDown } from '@/features/editor/core/hooks/useKeyDown'
import { SHORTCUTS } from '@/features/editor/core/constants/shortcuts'
import { matchesShortcut, isKey } from '@/shared/utils/keyboard'
import { useTool } from './useTool'

/** Registers global keyboard shortcuts for tool switching. */
export function useToolShortcuts() {
  const { setTool, setSubTool } = useTool()

  useKeyDown((e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

    if (isKey(e, 'escape')) {
      setTool('move')
      return
    }

    const match = SHORTCUTS.find((s) => matchesShortcut(e, s))
    if (match) {
      e.preventDefault()
      match.onSelect?.()
      if (!match.action) {
        if (match.subTool) setSubTool(match.tool, match.subTool)
        else setTool(match.tool)
      }
    }
  })
}
