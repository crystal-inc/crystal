import { useMemo, useState, type ReactNode, type RefObject } from 'react';
import {
  LayersContext,
  type LayersContextValue,
} from '../context/LayersContext';
import { useLayerCollapse } from '../hooks/useLayerCollapse';
import { useRenameShortcut } from '../hooks/useRenameShortcut';
import { useSelectedIds } from '@/features/editor/core/hooks/useSelection';

interface LayersProviderProps {
  children: ReactNode;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
}

/** Provides layer collapse state + page inline-rename state + layer inline-rename
 *  state + `lastInteractedRowId` to the layers compound. Page rename state lives
 *  here (rather than inside `Pages`) so the section header's `+` button can lift
 *  a freshly-added page into edit mode without prop-drilling or imperative refs.
 *  Layer rename state mirrors the same shape so F2 / double-click can drive an
 *  inline rename input. `lastInteractedRowId` is UX state (which row was clicked
 *  last) — it belongs here, not in the domain-only selection store. */
export function LayersProvider({
  children,
  scrollContainerRef,
}: LayersProviderProps) {
  const { collapsedKeys, setCollapsedKeys, toggleCollapse } =
    useLayerCollapse();
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const [lastInteractedRowId, setLastInteractedRowId] = useState<string | null>(
    null,
  );

  // When nothing is selected, the "last interacted row" is meaningless (it would
  // only confuse F2 / rename-from-double-click resolution) — DERIVE it as null
  // rather than syncing state in an effect.
  const selectionSize = useSelectedIds().size;
  const effectiveLastInteractedRowId =
    selectionSize === 0 ? null : lastInteractedRowId;

  useRenameShortcut(setRenamingNodeId, effectiveLastInteractedRowId);

  const value = useMemo<LayersContextValue>(
    () => ({
      state: {
        collapsedKeys,
        editingPageId,
        renamingNodeId,
        lastInteractedRowId: effectiveLastInteractedRowId,
      },
      actions: {
        toggleCollapse,
        setCollapsedKeys,
        setEditingPageId,
        setRenamingNodeId,
        setLastInteractedRowId,
      },
      meta: { scrollContainerRef: scrollContainerRef ?? null },
    }),
    [
      collapsedKeys,
      toggleCollapse,
      setCollapsedKeys,
      editingPageId,
      renamingNodeId,
      effectiveLastInteractedRowId,
      scrollContainerRef,
    ],
  );

  return <LayersContext value={value}>{children}</LayersContext>;
}
