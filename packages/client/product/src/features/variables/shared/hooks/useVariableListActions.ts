import { useCallback, useState } from 'react';
import type { VariableId, VariableType } from '@repo/engine/variables';
import { useVariableActions } from '@/features/editor/core/variables';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { notify } from '@repo/ui-kit/feedback/notify';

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
  const [editingVariableId, setEditingVariableId] = useState<VariableId | null>(null);
  const [editingSetId, setEditingSetId] = useState<string | null>(null);
  const [creatingType, setCreatingType] = useState<VariableType | null>(null);
  // Where the modal should open. Set alongside the path/type by the start
  // helpers so the modal anchors near whatever trigger opened it.
  const [anchor, setAnchor] = useState<ModalAnchor>(null);

  const {
    removeVariable,
    duplicateVariable,
    moveVariableToSet,
    duplicateVariableGroup,
    deleteVariableGroup,
    renameVariableGroup,
  } = useVariableActions();

  const { confirm, element: confirmDialog } = useConfirmDialog();

  const runAction = useCallback(async (
    label: string,
    action: () => Promise<unknown>,
  ): Promise<boolean> => {
    try {
      await action();
      return true;
    } catch {
      notify(`Could not ${label}`, { error: true });
      return false;
    }
  }, []);

  // Open the CREATE modal for `type`, anchored near the trigger (if provided).
  const startCreate = useCallback((type: VariableType, at?: ModalAnchor) => {
    setEditingSetId(null);
    setEditingVariableId(null);
    setEditingPath(null);
    setCreatingType(type);
    setAnchor(at ?? null);
  }, []);

  // Open the EDIT modal for `path`, anchored near the trigger (if provided).
  const startEdit = useCallback((setId: string, variableId: VariableId, path: string, at?: ModalAnchor) => {
    setCreatingType(null);
    setEditingSetId(setId);
    setEditingVariableId(variableId);
    setEditingPath(path);
    setAnchor(at ?? null);
  }, []);

  const handleCloseEdit = useCallback(() => {
    setEditingPath(null);
    setEditingSetId(null);
    setEditingVariableId(null);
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
      await runAction('delete variable', () => removeVariable(activeSetId, path));
    },
    [activeSetId, removeVariable, confirm, runAction],
  );

  const handleDuplicateVariable = useCallback(
    async (path: string) => {
      if (!activeSetId) return;
      await runAction('duplicate Token', () => duplicateVariable(activeSetId, path));
    },
    [activeSetId, duplicateVariable, runAction],
  );

  const handleMoveVariable = useCallback(
    async (path: string, toSetId: string) => {
      if (!activeSetId) return;
      await runAction('move Token', () =>
        moveVariableToSet(activeSetId, path, toSetId),
      );
    },
    [activeSetId, moveVariableToSet, runAction],
  );

  const handleRenameGroup = useCallback(
    async (oldPath: string, newPath: string): Promise<boolean> => {
      if (!activeSetId) return false;
      return runAction('rename variable group', () => (
        renameVariableGroup(activeSetId, oldPath, newPath)
      ));
    },
    [activeSetId, renameVariableGroup, runAction],
  );

  const handleDuplicateGroup = useCallback(
    async (prefix: string): Promise<boolean> => {
      if (!activeSetId) return false;
      return runAction('duplicate variable group', () => (
        duplicateVariableGroup(activeSetId, prefix)
      ));
    },
    [activeSetId, duplicateVariableGroup, runAction],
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
      await runAction('delete variable group', () => deleteVariableGroup(activeSetId, prefix));
    },
    [activeSetId, deleteVariableGroup, confirm, runAction],
  );

  return {
    editingPath,
    editingSetId,
    editingVariableId,
    creatingType,
    anchor,
    startCreate,
    startEdit,
    handleCloseEdit,
    handleDeleteVariable,
    handleDuplicateVariable,
    handleMoveVariable,
    handleRenameGroup,
    handleDuplicateGroup,
    handleDeleteGroup,
    confirm,
    confirmDialog,
  };
}

export type UseVariableListActions = ReturnType<typeof useVariableListActions>;
