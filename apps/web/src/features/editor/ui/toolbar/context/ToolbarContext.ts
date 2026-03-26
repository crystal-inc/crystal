import { createContext, use } from 'react'

export interface ToolbarContextValue {
  state: {
    orientation: 'horizontal' | 'vertical'
    variant: 'compact' | 'default'
  }
  actions: {}
  meta: {}
}

export const ToolbarContext = createContext<ToolbarContextValue | null>(null)

export function useToolbarContext(): ToolbarContextValue {
  const ctx = use(ToolbarContext)
  if (!ctx) throw new Error('Toolbar.* components must be used within <Toolbar.Provider>')
  return ctx
}
