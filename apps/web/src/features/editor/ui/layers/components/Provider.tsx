import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { LayersContext, type LayersContextValue } from '../context/LayersContext'
import { useLayerCollapse } from '../hooks/useLayerCollapse'
import { useRenameShortcut } from '../hooks/useRenameShortcut'
import { useSelectionStore } from '@/features/editor/core/stores/selection'

interface LayersProviderProps {
  children: ReactNode
}

/** Provides layer collapse state + page inline-rename state + layer inline-rename
 *  state + `lastInteractedRowId` to the layers compound. Page rename state lives
 *  here (rather than inside `Pages`) so the section header's `+` button can lift
 *  a freshly-added page into edit mode without prop-drilling or imperative refs.
 *  Layer rename state mirrors the same shape so F2 / double-click can drive an
 *  inline rename input. `lastInteractedRowId` is UX state (which row was clicked
 *  last) — it belongs here, not in the domain-only selection store. */
export function LayersProvider({ children }: LayersProviderProps) {
  const { collapsedIds, setCollapsedIds, toggleCollapse } = useLayerCollapse()
  const [editingPageId, setEditingPageId] = useState<string | null>(null)
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null)
  const [lastInteractedRowId, setLastInteractedRowId] = useState<string | null>(null)
  useRenameShortcut(setRenamingNodeId, lastInteractedRowId)

  // Mirror the previous `clearSelection` behavior — when nothing is selected,
  // the "last interacted row" is meaningless and would only confuse the F2 +
  // rename-from-double-click resolution.
  const selectionSize = useSelectionStore((s) => s.selectedIds.size)
  useEffect(() => {
    if (selectionSize === 0) setLastInteractedRowId(null)
  }, [selectionSize])

  const value = useMemo<LayersContextValue>(
    () => ({
      state: { collapsedIds, editingPageId, renamingNodeId, lastInteractedRowId },
      actions: {
        toggleCollapse,
        setCollapsedIds,
        setEditingPageId,
        setRenamingNodeId,
        setLastInteractedRowId,
      },
      meta: {},
    }),
    [collapsedIds, toggleCollapse, setCollapsedIds, editingPageId, renamingNodeId, lastInteractedRowId],
  )

  return <LayersContext value={value}>{children}</LayersContext>
}
