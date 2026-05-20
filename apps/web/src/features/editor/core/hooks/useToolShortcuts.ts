import { useKeyDown } from '@repo/shared/react'
import { isTextEditingActive } from '@repo/engine/scene'
import { SHORTCUTS } from '@/features/editor/core/constants'
import { matchesShortcut, isKey } from '@/shared/utils/keyboard'
import { useEditingStore } from '@/features/editor/core/stores/editing'
import { useSceneStore } from '@/features/editor/core/stores/scene'
import { useActiveTool } from './useTool'

/** Registers global keyboard shortcuts for tool switching. */
export function useToolShortcuts() {
  const { setTool, setSubTool } = useActiveTool()

  useKeyDown((e: KeyboardEvent) => {
    // Form elements outside the canvas (property panel, modals, etc.).
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

    // Canvas-side text editing: defer single-letter tool shortcuts (T/F/R/S
    // …) to PM so typing them inserts the character. Same predicate is used
    // by renderer's KeyboardHandler.
    const editingNodeId = useEditingStore.getState().nodeId
    const graph = useSceneStore.getState().graph
    if (isTextEditingActive(editingNodeId, graph)) return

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
