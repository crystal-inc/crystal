import { createContext, use } from 'react'

export interface EditorContextValue {
  state: { leftPanelVisible: boolean; rightPanelVisible: boolean }
  actions: { toggleLeftPanel: () => void; toggleRightPanel: () => void }
  meta: {}
}

export const EditorContext = createContext<EditorContextValue | null>(null)

export function useEditorContext(): EditorContextValue {
  const ctx = use(EditorContext)
  if (!ctx) throw new Error('Editor.* components must be used within <Editor.Provider>')
  return ctx
}
