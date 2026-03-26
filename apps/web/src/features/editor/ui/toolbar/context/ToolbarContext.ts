import { createContext, use } from 'react'

export interface ToolbarContextValue {
  state: {
    orientation: 'horizontal' | 'vertical'
    variant: 'compact' | 'default'
  }
  actions: {}
  meta: {}
}

/** Context for toolbar orientation and variant. */
export const ToolbarContext = createContext<ToolbarContextValue | null>(null)

/** Returns toolbar orientation and variant. Throws outside ToolbarProvider. */
export function useToolbarContext(): ToolbarContextValue {
  const ctx = use(ToolbarContext)
  if (!ctx) throw new Error('Toolbar.* components must be used within <Toolbar.Provider>')
  return ctx
}
