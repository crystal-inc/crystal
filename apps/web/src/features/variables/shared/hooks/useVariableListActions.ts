import { useCallback, useState } from 'react';
import type { VariableType } from '@repo/engine/variables';
import { useVariableActions } from '@/features/editor/core/variables';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';

/**
 * Cohesive "variable list actions" unit scoped to an active set. Bundles the
 * edit/create state (`editingPath` / `creatingType`) with the group + variable
 * mutation handlers and the confirm-dialog wiring the destructive ones need.
 *
 * Shared so the existing manager modal and a future simple panel drive the
 * variable list through one source of truth. `confirm` is re-exposed so a host
 * can reuse the SAME dialog for adjacent destructive actions (e.g. delete-all-
 * unused) instead of mounting a second one; render `confirmDialog` once.
 */
/** Trigger-relative point the edit/create modal opens near. Null → centered. */
type ModalAnchor = { x: number; y: number } | null;

export function useVariableListActions(activeSetId: string | null) {
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [creatingType, setCreatingType] = useState<VariableType | null>(null);
  // Where the modal should open. Set alongside the path/type by the start
  // helpers so the modal anchors near whatever trigger opened it.
  const [anchor, setAnchor] = useState<ModalAnchor>(null);

  const {
    removeVariable,
    duplicateVariableGroup,
    deleteVariableGroup,
    renameVariableGroup,
  } = useVariableActions();

  const { confirm, element: confirmDialog } = useConfirmDialog();

  // Open the CREATE modal for `type`, anchored near the trigger (if provided).
  const startCreate = useCallback((type: VariableType, at?: ModalAnchor) => {
    setEditingPath(null);
    setCreatingType(type);
    setAnchor(at ?? null);
  }, []);

  // Open the EDIT modal for `path`, anchored near the trigger (if provided).
  const startEdit = useCallback((path: string, at?: ModalAnchor) => {
    setCreatingType(null);
    setEditingPath(path);
    setAnchor(at ?? null);
  }, []);

  const handleCloseEdit = useCallback(() => {
    setEditingPath(null);
    setCreatingType(null);
    setAnchor(null);
  }, []);

  const handleDeleteVariable = useCallback(
    async (path: string) => {
      if (!activeSetId) return;
      const ok = await confirm({
        title: 'Delete variable',
        message: `Delete variable "${path}"? Any bindings pointing to it will become broken references.`,
        confirmLabel: 'Delete',
        destructive: true,
      });
      if (!ok) return;
      removeVariable(activeSetId, path);
    },
    [activeSetId, removeVariable, confirm],
  );

  const handleRenameGroup = useCallback(
    (oldPath: string, newPath: string) => {
      if (!activeSetId) return;
      renameVariableGroup(activeSetId, oldPath, newPath);
    },
    [activeSetId, renameVariableGroup],
  );

  const handleDuplicateGroup = useCallback(
    (prefix: string) => {
      if (!activeSetId) return;
      duplicateVariableGroup(activeSetId, prefix);
    },
    [activeSetId, duplicateVariableGroup],
  );

  const handleDeleteGroup = useCallback(
    async (prefix: string) => {
      if (!activeSetId) return;
      const ok = await confirm({
        title: 'Delete group',
        message: `Delete group "${prefix}" and every variable under it?`,
        confirmLabel: 'Delete group',
        destructive: true,
      });
      if (!ok) return;
      deleteVariableGroup(activeSetId, prefix);
    },
    [activeSetId, deleteVariableGroup, confirm],
  );

  return {
    editingPath,
    creatingType,
    anchor,
    startCreate,
    startEdit,
    handleCloseEdit,
    handleDeleteVariable,
    handleRenameGroup,
    handleDuplicateGroup,
    handleDeleteGroup,
    confirm,
    confirmDialog,
  };
}

export type UseVariableListActions = ReturnType<typeof useVariableListActions>;
