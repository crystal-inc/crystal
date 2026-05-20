import { createContext, use } from 'react'

export interface LayersContextValue {
  state: {
    collapsedIds: Set<string>
    /** Id of the page currently in inline-rename mode, or `null`. Lifted up
     *  to context so the `Section` header's `+` button can both insert a
     *  fresh page and immediately put it in edit mode without `Pages` having
     *  to expose imperative handles. */
    editingPageId: string | null
    /** Row currently rendering its inline rename input. `null` when idle. */
    renamingNodeId: string | null
  }
  actions: {
    toggleCollapse: (id: string) => void
    setCollapsedIds: (fn: (prev: Set<string>) => Set<string>) => void
    setEditingPageId: (id: string | null) => void
    setRenamingNodeId: (id: string | null) => void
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
