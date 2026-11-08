import { useCallback } from 'react';
import { useTokenActions } from '@/features/editor/core/tokens';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { runNotifiedAction } from '@/shared/runNotifiedAction';

/**
 * Token and group mutations for a list whose rows come from MANY Sets: every
 * handler names the Set it acts on. Destructive ones confirm first through one
 * dialog; render `confirmDialog` once. `confirm` is exposed so a host can reuse
 * that same dialog for adjacent destructive actions.
 */
export function useTokenPanelActions() {
  const {
    removeToken,
    duplicateToken,
    moveTokenToSet,
    duplicateTokenGroup,
    deleteTokenGroup,
    renameTokenGroup,
  } = useTokenActions();
  const { confirm, element: confirmDialog } = useConfirmDialog();

  const handleDeleteToken = useCallback(
    async (setId: string, path: string): Promise<void> => {
      const ok = await confirm({
        title: 'Delete Token',
        message: `Delete Token "${path}"? Any bindings pointing to it will become broken references.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        destructive: true,
      });
      if (!ok) return;
      await runNotifiedAction('delete Token', () => removeToken(setId, path));
    },
    [confirm, removeToken],
  );

  const handleDuplicateToken = useCallback(
    async (setId: string, path: string): Promise<void> => {
      await runNotifiedAction('duplicate Token', () =>
        duplicateToken(setId, path),
      );
    },
    [duplicateToken],
  );

  const handleMoveToken = useCallback(
    async (fromSetId: string, path: string, toSetId: string): Promise<void> => {
      await runNotifiedAction('move Token', () =>
        moveTokenToSet(fromSetId, path, toSetId),
      );
    },
    [moveTokenToSet],
  );

  const handleRenameGroup = useCallback(
    (setId: string, oldPrefix: string, newPrefix: string): Promise<boolean> =>
      runNotifiedAction('rename Token group', () =>
        renameTokenGroup(setId, oldPrefix, newPrefix),
      ),
    [renameTokenGroup],
  );

  const handleDuplicateGroup = useCallback(
    (setId: string, prefix: string): Promise<boolean> =>
      runNotifiedAction('duplicate Token group', () =>
        duplicateTokenGroup(setId, prefix),
      ),
    [duplicateTokenGroup],
  );

  const handleDeleteGroup = useCallback(
    async (setId: string, prefix: string): Promise<void> => {
      const ok = await confirm({
        title: 'Delete group',
        message: `Delete group "${prefix}" and every Token under it?`,
        confirmLabel: 'Delete group',
        cancelLabel: 'Cancel',
        destructive: true,
      });
      if (!ok) return;
      await runNotifiedAction('delete Token group', () =>
        deleteTokenGroup(setId, prefix),
      );
    },
    [confirm, deleteTokenGroup],
  );

  return {
    handleDeleteToken,
    handleDuplicateToken,
    handleMoveToken,
    handleRenameGroup,
    handleDuplicateGroup,
    handleDeleteGroup,
    confirm,
    confirmDialog,
  };
}

export type UseTokenPanelActions = ReturnType<typeof useTokenPanelActions>;
