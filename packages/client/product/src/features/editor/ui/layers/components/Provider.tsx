import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { SceneTarget } from '@repo/engine/scene';
import {
  LayersContext,
  type LayersContextValue,
} from '../context/LayersContext';
import { useLayerCollapse } from '../hooks/useLayerCollapse';
import { useRenameShortcut } from '../hooks/useRenameShortcut';
import { useHasSelectedNodes } from '@/features/editor/core/hooks/useSelection';

interface LayersProviderProps {
  children: ReactNode;
  /** The rename shortcut picked a row: whatever hides the rows shows them. */
  onRenameStart?: () => void;
}

/** Provides layer collapse state + page inline-rename state + layer inline-rename
 *  state + `lastInteractedRowId` to the layers compound. Page rename state lives
 *  here so row actions can coordinate inline editing without prop-drilling.
 *  Layer rename state mirrors the same shape so F2 / double-click can drive an
 *  inline rename input. `lastInteractedRowId` is UX state (which row was clicked
 *  last). It belongs here, not in the domain-only selection store. */
export function LayersProvider({
  children,
  onRenameStart,
}: LayersProviderProps) {
  const { collapsedKeys, setCollapsedKeys, toggleCollapse } =
    useLayerCollapse();
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const [lastInteractedRowId, setLastInteractedRowId] = useState<string | null>(
    null,
  );
  const rangeBaseRef = useRef<readonly SceneTarget[] | null>(null);

  // When nothing is selected, the "last interacted row" is meaningless (it would
  // only confuse F2 / rename-from-double-click resolution): DERIVE it as null
  // rather than syncing state in an effect. Reads a boolean rather than the
  // selected-id set: this provider sits above every row, and projecting the
  // whole selection here would rebuild a set of all selected ids on every
  // pointermove of a marquee.
  const hasSelection = useHasSelectedNodes();
  const effectiveLastInteractedRowId = hasSelection
    ? lastInteractedRowId
    : null;

  useRenameShortcut((id) => {
    onRenameStart?.();
    setRenamingNodeId(id);
  }, effectiveLastInteractedRowId);

  const actions = useMemo<LayersContextValue['actions']>(
    () => ({
      toggleCollapse,
      setCollapsedKeys,
      setEditingPageId,
      setRenamingNodeId,
      setLastInteractedRowId,
      getRangeBase: () => rangeBaseRef.current,
      setRangeBase: (targets) => {
        rangeBaseRef.current = targets;
      },
    }),
    [toggleCollapse, setCollapsedKeys],
  );
  const value = useMemo<LayersContextValue>(
    () => ({
      state: {
        collapsedKeys,
        editingPageId,
        renamingNodeId,
        lastInteractedRowId: effectiveLastInteractedRowId,
      },
      actions,
    }),
    [
      collapsedKeys,
      actions,
      editingPageId,
      renamingNodeId,
      effectiveLastInteractedRowId,
    ],
  );

  return <LayersContext value={value}>{children}</LayersContext>;
}
