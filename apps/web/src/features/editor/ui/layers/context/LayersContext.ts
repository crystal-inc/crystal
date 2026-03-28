import { createContext, use } from 'react'

export interface LayersContextValue {
  state: { collapsedIds: Set<string> }
  actions: {
    toggleCollapse: (id: string) => void
    setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void
  }
  meta: {}
}

/** Context for layer tree collapse state. */
export const LayersContext = createContext<LayersContextValue | null>(null)

/** Returns layers collapse state and actions. Throws outside LayersProvider. */
export function useLayersContext(): LayersContextValue {
  const ctx = use(LayersContext)
  if (!ctx) throw new Error('Layers.* components must be used within <Layers.Provider>')
  return ctx
}
