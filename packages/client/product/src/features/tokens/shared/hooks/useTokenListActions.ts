import { useCallback, useState } from 'react';
import type { TokenId, TokenType } from '@repo/engine/tokens';
import { useTokenActions } from '@/features/editor/core/tokens';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { runNotifiedAction } from '@/shared/runNotifiedAction';

/**
 * Cohesive "token list actions" unit scoped to an active set. Bundles the
 * edit/create state (`editingPath` / `creatingType`) with the group + token
 * mutation handlers and the confirm-dialog wiring the destructive ones need.
 *
 * Shared so the existing manager modal and a future simple panel drive the
 * token list through one source of truth. `confirm` is re-exposed so a host
 * can reuse the SAME dialog for adjacent destructive actions (e.g. delete-all-
 * unused) instead of mounting a second one; render `confirmDialog` once.
 */
/** Trigger-relative point the edit/create modal opens near. Null → centered. */
type ModalAnchor = { x: number; y: number } | null;

export function useTokenListActions(activeSetId: string | null) {
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingTokenId, setEditingTokenId] = useState<TokenId | null>(null);
  const [editingSetId, setEditingSetId] = useState<string | null>(null);
  const [creatingType, setCreatingType] = useState<TokenType | null>(null);
  /** Group a new Token joins, when the `+` pressed belonged to one. */
  const [creatingPrefix, setCreatingPrefix] = useState<string | null>(null);
  // Where the modal should open. Set alongside the path/type by the start
  // helpers so the modal anchors near whatever trigger opened it.
  const [anchor, setAnchor] = useState<ModalAnchor>(null);

  const {
    removeToken,
    duplicateToken,
    moveTokenToSet,
    duplicateTokenGroup,
    deleteTokenGroup,
    renameTokenGroup,
  } = useTokenActions();

  const { confirm, element: confirmDialog } = useConfirmDialog();

  // Open the CREATE modal for `type`, anchored near the trigger (if provided).
  const startCreate = useCallback(
    (type: TokenType, at?: ModalAnchor, prefix?: string) => {
      setEditingSetId(null);
      setEditingTokenId(null);
      setEditingPath(null);
      setCreatingType(type);
      setCreatingPrefix(prefix ?? null);
      setAnchor(at ?? null);
    },
    [],
  );

  // Open the EDIT modal for `path`, anchored near the trigger (if provided).
  const startEdit = useCallback((setId: string, tokenId: TokenId, path: string, at?: ModalAnchor) => {
    setCreatingType(null);
    setCreatingPrefix(null);
    setEditingSetId(setId);
    setEditingTokenId(tokenId);
    setEditingPath(path);
    setAnchor(at ?? null);
  }, []);

  const handleCloseEdit = useCallback(() => {
    setEditingPath(null);
    setEditingSetId(null);
    setEditingTokenId(null);
    setCreatingType(null);
    setAnchor(null);
  }, []);

  const handleDeleteToken = useCallback(
    async (path: string) => {
      if (!activeSetId) return;
      const ok = await confirm({
        title: 'Delete Token',
        message: `Delete Token "${path}"? Any bindings pointing to it will become broken references.`,
        confirmLabel: 'Delete',
        destructive: true,
      });
      if (!ok) return;
      await runNotifiedAction('delete Token', () => removeToken(activeSetId, path));
    },
    [activeSetId, removeToken, confirm],
  );

  const handleDuplicateToken = useCallback(
    async (path: string) => {
      if (!activeSetId) return;
      await runNotifiedAction('duplicate Token', () => duplicateToken(activeSetId, path));
    },
    [activeSetId, duplicateToken],
  );

  const handleMoveToken = useCallback(
    async (path: string, toSetId: string) => {
      if (!activeSetId) return;
      await runNotifiedAction('move Token', () =>
        moveTokenToSet(activeSetId, path, toSetId),
      );
    },
    [activeSetId, moveTokenToSet],
  );

  const handleRenameGroup = useCallback(
    async (oldPath: string, newPath: string): Promise<boolean> => {
      if (!activeSetId) return false;
      return runNotifiedAction('rename Token group', () => (
        renameTokenGroup(activeSetId, oldPath, newPath)
      ));
    },
    [activeSetId, renameTokenGroup],
  );

  const handleDuplicateGroup = useCallback(
    async (prefix: string): Promise<boolean> => {
      if (!activeSetId) return false;
      return runNotifiedAction('duplicate Token group', () => (
        duplicateTokenGroup(activeSetId, prefix)
      ));
    },
    [activeSetId, duplicateTokenGroup],
  );

  const handleDeleteGroup = useCallback(
    async (prefix: string) => {
      if (!activeSetId) return;
      const ok = await confirm({
        title: 'Delete group',
        message: `Delete group "${prefix}" and every Token under it?`,
        confirmLabel: 'Delete group',
        destructive: true,
      });
      if (!ok) return;
      await runNotifiedAction('delete Token group', () => deleteTokenGroup(activeSetId, prefix));
    },
    [activeSetId, deleteTokenGroup, confirm],
  );

  return {
    editingPath,
    editingSetId,
    editingTokenId,
    creatingType,
    creatingPrefix,
    anchor,
    startCreate,
    startEdit,
    handleCloseEdit,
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

export type UseTokenListActions = ReturnType<typeof useTokenListActions>;
