import { useMemo, useState, type ReactNode } from 'react'
import { LayersContext, type LayersContextValue } from '../context/LayersContext'
import { useLayerCollapse } from '../hooks/useLayerCollapse'

interface LayersProviderProps {
  children: ReactNode
}

/** Provides layer collapse state + page inline-rename state to the layers
 *  compound. Page rename state lives here (rather than inside `Pages`) so
 *  the section header's `+` button can lift a freshly-added page into edit
 *  mode without prop-drilling or imperative refs. */
export function LayersProvider({ children }: LayersProviderProps) {
  const { collapsedIds, setCollapsedIds, toggleCollapse } = useLayerCollapse()
  const [editingPageId, setEditingPageId] = useState<string | null>(null)

  const value = useMemo<LayersContextValue>(
    () => ({
      state: { collapsedIds, editingPageId },
      actions: { toggleCollapse, setCollapsedIds, setEditingPageId },
      meta: {},
    }),
    [collapsedIds, toggleCollapse, setCollapsedIds, editingPageId],
  )

  return <LayersContext value={value}>{children}</LayersContext>
}
