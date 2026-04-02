import { createContext, use } from 'react'

export interface EditorContextValue {
  state: { leftPanelVisible: boolean; rightPanelVisible: boolean }
  actions: { toggleLeftPanel: () => void; toggleRightPanel: () => void }
  meta: {}
}

/** Context for editor-level UI state (panel visibility). */
export const EditorContext = createContext<EditorContextValue | null>(null)

/** Returns editor UI state and actions. Throws outside EditorProvider. */
export function useEditorContext(): EditorContextValue {
  const ctx = use(EditorContext)
  if (!ctx) throw new Error('Editor.* components must be used within <Editor.Provider>')
  return ctx
}
