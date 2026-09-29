import { useState, useMemo } from 'react';
import { X, Plus } from '@repo/ui-kit/icons';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { TokenThemeSetConfig, TokenThemeGroup } from '@repo/engine/tokens';
import { useTokenSets, useTokenActions } from '@/features/editor/core/tokens';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import {
  DismissHoldContext,
  useDismissHoldOwner,
} from '@/shared/overlays/dismissHold';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { useTokenThemeManagement } from '../hooks/useTokenThemeManagement';
import { TokenThemeEditForm } from './TokenThemeEditForm';
import { TokenThemeGroupSection } from './TokenThemeGroupSection';
import { computeSetCoverage } from '../../shared/domain/coverage';
import { countNoun } from '@/shared/utils/countNoun';

interface ManageTokenThemesModalProps {
  open: boolean;
  onClose: () => void;
}

export function ManageTokenThemesModal({
  open,
  onClose,
}: ManageTokenThemesModalProps) {
  const { themes, groups, existingGroupNames, saveTokenTheme } =
    useTokenThemeManagement();
  const themeGroups = useMemo(
    () => new Map(groups.map((group) => [group.id, group])),
    [groups],
  );
  const sets = useTokenSets();
  const { renameTokenThemeGroup, deleteTokenThemeGroup, deleteTokenTheme } =
    useTokenActions();

  const [editingTokenThemeId, setEditingTokenThemeId] = useState<string | null>(
    null,
  );
  const [creatingInGroup, setCreatingInGroup] = useState<string | null>(null);
  const [collapsedCollections, setCollapsedCollections] = useState<Set<string>>(
    new Set(),
  );

  function toggleCollectionCollapse(groupId: string) {
    setCollapsedCollections((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function handleSaveMode(
    name: string,
    groupName: string,
    selectedSets: TokenThemeSetConfig[],
  ) {
    saveTokenTheme(editingTokenThemeId, name, groupName, selectedSets);
    setEditingTokenThemeId(null);
    setCreatingInGroup(null);
  }

  const dismissHold = useDismissHoldOwner();
  // This dialog OWNS the hold, so its own confirmations name it directly; the
  // Set list's, further down the tree, find it through the context.
  const { confirm, element: confirmDialog } = useConfirmDialog({
    hold: dismissHold.hold,
  });
  const askToDelete = (title: string, message: string) =>
    confirm({
      title,
      message,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      destructive: true,
    });

  async function handleDeleteMode(themeId: string) {
    const name = themes.get(themeId)?.name ?? themeId;
    const ok = await askToDelete('Delete theme', `Delete theme “${name}”?`);
    if (!ok) return;
    await runNotifiedAction('delete the Theme', () => deleteTokenTheme(themeId));
    if (editingTokenThemeId === themeId) setEditingTokenThemeId(null);
  }

  async function handleDeleteGroup(group: TokenThemeGroup) {
    const ok = await askToDelete(
      'Delete theme group',
      `Delete theme group “${group.name}” and its ${countNoun(group.themeIds.length, 'theme')}?`,
    );
    if (!ok) return;
    await runNotifiedAction('delete the Theme Group', () =>
      deleteTokenThemeGroup(group.id),
    );
  }

  const isEditing = editingTokenThemeId !== null || creatingInGroup !== null;
  const editingTokenTheme = editingTokenThemeId
    ? themes.get(editingTokenThemeId)
    : undefined;

  const editingCoverage = useMemo(() => {
    // Find the group for the theme being edited or created
    let targetCollection: TokenThemeGroup | undefined;
    if (editingTokenThemeId) {
      for (const group of themeGroups.values()) {
        if (group.themeIds.includes(editingTokenThemeId)) {
          targetCollection = group;
          break;
        }
      }
    } else if (creatingInGroup) {
      for (const group of themeGroups.values()) {
        if (group.name === creatingInGroup) {
          targetCollection = group;
          break;
        }
      }
    }
    if (!targetCollection) return undefined;
    return computeSetCoverage(sets, targetCollection, themes);
  }, [editingTokenThemeId, creatingInGroup, sets, themeGroups, themes]);

  return (
    <>
      <Dialog
        open={open}
        onClose={dismissHold.guard(onClose)}
        ariaLabel='Manage themes'
        closeOnOutsideClick
        className='w-[480px] max-h-[520px] p-0 flex flex-col'
      >
        <DismissHoldContext value={dismissHold.hold}>
          {/* Header */}
          <div className='flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]'>
            <span className='text-title font-medium text-[var(--foreground)]'>
              Manage Themes
            </span>
            {/* Named after what it closes, not after itself: this dialog can stand
             *  over the Tokens panel while another surface holds its own ✕, and a
             *  button called only "Close" says nothing about which one goes. */}
            <button
              type='button'
              aria-label='Close Manage Themes'
              className='p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors'
              onClick={onClose}
            >
              <X aria-hidden='true' size={14} />
            </button>
          </div>

          {/* Collections + themes list */}
          <div className='flex-1 overflow-y-auto px-4 py-2'>
            {[...themeGroups.values()].map((group) => (
              <TokenThemeGroupSection
                key={group.id}
                group={group}
                themes={themes}
                collapsed={collapsedCollections.has(group.id)}
                onToggle={() => toggleCollectionCollapse(group.id)}
                onAddTokenTheme={() => {
                  setCreatingInGroup(group.name);
                  setEditingTokenThemeId(null);
                }}
                onEditTokenTheme={(themeId) => {
                  setEditingTokenThemeId(themeId);
                  setCreatingInGroup(null);
                }}
                onDeleteTokenTheme={(themeId) => void handleDeleteMode(themeId)}
                onRenameGroup={(name) => {
                  void runNotifiedAction('rename the Theme Group', () =>
                    renameTokenThemeGroup(group.id, name),
                  );
                }}
                onDeleteGroup={() => void handleDeleteGroup(group)}
              />
            ))}

            {/* The empty line reports a FACT about the document, and it stops being
             *  worth reporting the moment the user is acting on it: telling someone
             *  there are no Token Themes while they are filling in the form that makes
             *  one is noise, and the form below is already the answer. The Sets
             *  list next door hides its own empty line the same way while a Set is
             *  being named. */}
            {themeGroups.size === 0 && !isEditing && (
              <div className='text-label text-[var(--foreground-muted)] py-4 text-center'>
                No Themes yet
              </div>
            )}

            {/* New Mode button */}
            <button
              type='button'
              className='flex items-center gap-1 h-7 px-1 text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors'
              onClick={() => {
                setCreatingInGroup('');
                setEditingTokenThemeId(null);
              }}
            >
              <Plus size={12} />
              New Theme
            </button>
          </div>

          {/* Edit form */}
          {isEditing && (
            <TokenThemeEditForm
              key={editingTokenThemeId ?? creatingInGroup ?? ''}
              tokenTheme={editingTokenTheme}
              tokenThemeGroupName={
                editingTokenTheme
                  ? themeGroups.get(editingTokenTheme.groupId)?.name
                  : undefined
              }
              defaultGroupName={creatingInGroup ?? undefined}
              existingGroupNames={existingGroupNames}
              coverage={editingCoverage}
              onSave={handleSaveMode}
              onCancel={() => {
                setEditingTokenThemeId(null);
                setCreatingInGroup(null);
              }}
            />
          )}
        </DismissHoldContext>
      </Dialog>
      {confirmDialog}
    </>
  );
}
