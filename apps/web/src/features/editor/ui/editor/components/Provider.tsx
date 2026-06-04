import { type ReactNode, useMemo, useReducer } from 'react'
import { EditorContext, type EditorContextValue } from '../context/EditorContext'
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext'
import { useUndoKeyboard } from '@/features/editor/core/workspace/useUndoKeyboard'
import { useUndoSelectionSidecar } from '@/features/editor/core/workspace/useUndo'
import { usePageChangeExitEditing } from '@/features/editor/core/workspace/usePageChangeExitEditing'
import { useDuplicateKeyboard } from '@/features/editor/core/workspace/useDuplicateKeyboard'
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts'
import { useInspirationRun } from '@/features/editor/core/hooks/useInspiration'
import { useAiChatShortcut } from '@/features/editor/core/hooks/useAiChatShortcut'

interface State {
  leftPanelVisible: boolean
  rightPanelVisible: boolean
}

type Action = { type: 'TOGGLE_LEFT' } | { type: 'TOGGLE_RIGHT' }

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'TOGGLE_LEFT':
      return { ...state, leftPanelVisible: !state.leftPanelVisible }
    case 'TOGGLE_RIGHT':
      return { ...state, rightPanelVisible: !state.rightPanelVisible }
    default:
      console.warn(`EditorProvider: unknown action type "${(action as { type: string }).type}"`)
      return state
  }
}

/** Provides editor UI state (panel visibility toggles) to compound children. */
export function EditorProvider({ children }: { children: ReactNode }) {
  const doc = useWorkspaceDoc()
  useUndoKeyboard(doc)
  useUndoSelectionSidecar(doc)
  usePageChangeExitEditing()
  useDuplicateKeyboard()
  useSelectionShortcuts()
  useInspirationRun()
  useAiChatShortcut()

  const [state, dispatch] = useReducer(reducer, {
    leftPanelVisible: true,
    rightPanelVisible: true,
  })

  const value: EditorContextValue = useMemo(
    () => ({
      state,
      actions: {
        toggleLeftPanel: () => dispatch({ type: 'TOGGLE_LEFT' }),
        toggleRightPanel: () => dispatch({ type: 'TOGGLE_RIGHT' }),
      },
      meta: {},
    }),
    [state],
  )

  return <EditorContext value={value}>{children}</EditorContext>
}
