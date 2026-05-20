import { useMemo, useState, type ReactNode } from 'react'
import { LayersContext, type LayersContextValue } from '../context/LayersContext'
import { useLayerCollapse } from '../hooks/useLayerCollapse'
import { useRenameShortcut } from '../hooks/useRenameShortcut'

interface LayersProviderProps {
  children: ReactNode
}

/** Provides layer collapse state + page inline-rename state + layer inline-rename
 *  state to the layers compound. Page rename state lives here (rather than inside
 *  `Pages`) so the section header's `+` button can lift a freshly-added page into
 *  edit mode without prop-drilling or imperative refs. Layer rename state mirrors
 *  the same shape so F2 / double-click can drive an inline rename input. */
export function LayersProvider({ children }: LayersProviderProps) {
  const { collapsedIds, setCollapsedIds, toggleCollapse } = useLayerCollapse()
  const [editingPageId, setEditingPageId] = useState<string | null>(null)
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null)
  useRenameShortcut(setRenamingNodeId)

  const value = useMemo<LayersContextValue>(
    () => ({
      state: { collapsedIds, editingPageId, renamingNodeId },
      actions: { toggleCollapse, setCollapsedIds, setEditingPageId, setRenamingNodeId },
      meta: {},
    }),
    [collapsedIds, toggleCollapse, setCollapsedIds, editingPageId, renamingNodeId],
  )

  return <LayersContext value={value}>{children}</LayersContext>
}
