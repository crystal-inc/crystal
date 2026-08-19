import { useState, useMemo } from 'react';
import { X, Plus } from '@repo/ui-kit/icons';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { ThemeSetConfig, ThemeGroup } from '@repo/engine/tokens';
import { useTokenSets, useTokenActions } from '@/features/editor/core/tokens';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { useThemeManagement } from '../hooks/useThemeManagement';
import { ThemeEditForm } from './ThemeEditForm';
import { ThemeGroupSection } from './ThemeGroupSection';
import { computeSetCoverage } from '../../shared/domain/coverage';

interface ManageThemesModalProps {
  open: boolean;
  onClose: () => void;
}

export function ManageThemesModal({ open, onClose }: ManageThemesModalProps) {
  const { themes, themeGroups, existingGroupNames, saveTheme, deleteTheme } = useThemeManagement();
  const sets = useTokenSets();
  const { renameThemeGroup, deleteThemeGroup } = useTokenActions();

  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [creatingInGroup, setCreatingInGroup] = useState<string | null>(null);
  const [collapsedCollections, setCollapsedCollections] = useState<Set<string>>(new Set());

  function toggleCollectionCollapse(groupId: string) {
    setCollapsedCollections((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function handleSaveMode(name: string, groupName: string, selectedSets: ThemeSetConfig[]) {
    saveTheme(editingThemeId, name, groupName, selectedSets);
    setEditingThemeId(null);
    setCreatingInGroup(null);
  }

  function handleDeleteMode(themeId: string) {
    deleteTheme(themeId);
    if (editingThemeId === themeId) setEditingThemeId(null);
  }

  const isEditing = editingThemeId !== null || creatingInGroup !== null;
  const editingTheme = editingThemeId ? themes.get(editingThemeId) : undefined;

  const editingCoverage = useMemo(() => {
    // Find the group for the theme being edited or created
    let targetCollection: ThemeGroup | undefined;
    if (editingThemeId) {
      for (const group of themeGroups.values()) {
        if (group.themeIds.includes(editingThemeId)) {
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
  }, [editingThemeId, creatingInGroup, sets, themeGroups, themes]);

  return (
    <Dialog open={open} onClose={onClose} ariaLabel="Manage themes" closeOnOutsideClick className="w-[480px] max-h-[520px] p-0 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-title font-medium text-[var(--foreground)]">Manage Themes</span>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      {/* Collections + themes list */}
      <div className="flex-1 overflow-y-auto px-4 py-2">
        {[...themeGroups.values()].map((group) => (
          <ThemeGroupSection
            key={group.id}
            group={group}
            themes={themes}
            collapsed={collapsedCollections.has(group.id)}
            onToggle={() => toggleCollectionCollapse(group.id)}
            onAddTheme={() => { setCreatingInGroup(group.name); setEditingThemeId(null); }}
            onEditTheme={(themeId) => { setEditingThemeId(themeId); setCreatingInGroup(null); }}
            onDeleteTheme={handleDeleteMode}
            onRenameGroup={(name) => {
              void runNotifiedAction('rename the Theme Group', () =>
                renameThemeGroup(group.id, name),
              );
            }}
            onDeleteGroup={() => {
              void runNotifiedAction('delete the Theme Group', () =>
                deleteThemeGroup(group.id),
              );
            }}
          />
        ))}

        {/* The empty line reports a FACT about the document, and it stops being
         *  worth reporting the moment the user is acting on it: telling someone
         *  there are no Themes while they are filling in the form that makes
         *  one is noise, and the form below is already the answer. The Sets
         *  list next door hides its own empty line the same way while a Set is
         *  being named. */}
        {themeGroups.size === 0 && !isEditing && (
          <div className="text-label text-[var(--foreground-muted)] py-4 text-center">
            No Themes yet
          </div>
        )}

        {/* New Mode button */}
        <button
          type="button"
          className="flex items-center gap-1 h-7 px-1 text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
          onClick={() => { setCreatingInGroup(''); setEditingThemeId(null); }}
        >
          <Plus size={12} />
          New Theme
        </button>
      </div>

      {/* Edit form */}
      {isEditing && (
        <ThemeEditForm
          key={editingThemeId ?? creatingInGroup ?? ''}
          theme={editingTheme}
          themeGroupName={
            editingTheme ? themeGroups.get(editingTheme.groupId)?.name : undefined
          }
          defaultGroupName={creatingInGroup ?? undefined}
          existingGroupNames={existingGroupNames}
          coverage={editingCoverage}
          onSave={handleSaveMode}
          onCancel={() => { setEditingThemeId(null); setCreatingInGroup(null); }}
        />
      )}
    </Dialog>
  );
}
