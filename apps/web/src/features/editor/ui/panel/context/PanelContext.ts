import { createContext, use } from 'react'

export interface PanelContextValue {
  state: { collapsed: boolean; width: number; side: 'left' | 'right' }
  actions: { toggle: () => void; resize: (width: number) => void }
  meta: {}
}

export const PanelContext = createContext<PanelContextValue | null>(null)

export function usePanelContext(): PanelContextValue {
  const ctx = use(PanelContext)
  if (!ctx) throw new Error('Panel.* components must be used within <Panel.Provider>')
  return ctx
}
