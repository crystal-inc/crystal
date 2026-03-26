import { createContext, use } from 'react'

export interface LayersContextValue {
  state: { collapsedIds: Set<string> }
  actions: {
    toggleCollapse: (id: string) => void
    setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void
  }
  meta: {}
}

export const LayersContext = createContext<LayersContextValue | null>(null)

export function useLayersContext(): LayersContextValue {
  const ctx = use(LayersContext)
  if (!ctx) throw new Error('Layers.* components must be used within <Layers.Provider>')
  return ctx
}
