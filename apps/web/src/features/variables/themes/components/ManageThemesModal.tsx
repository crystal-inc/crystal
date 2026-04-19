import { useState, useMemo } from 'react';
import { X, Plus } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { ThemeSetConfig, VariableSet, VariableTheme, VariableThemeGroup } from '@repo/engine/variables';
import { useVariableSets } from '../../shared/hooks';
import { useThemeManagement } from '../hooks/useThemeManagement';
import { ThemeEditForm } from './ThemeEditForm';
import { ThemeGroupSection } from './ThemeGroupSection';

function computeSetCoverage(
  sets: ReadonlyMap<string, VariableSet>,
  themeGroup: VariableThemeGroup,
  themes: ReadonlyMap<string, VariableTheme>,
): Map<string, { covered: number; total: number }> {
  const participatingSetIds = new Set<string>();
  for (const themeId of themeGroup.themeIds) {
    const theme = themes.get(themeId);
    if (!theme) continue;
    for (const sc of theme.selectedSets) {
      if (sc.status !== 'disabled') participatingSetIds.add(sc.setId);
    }
  }

  const allPaths = new Set<string>();
  for (const setId of participatingSetIds) {
    const set = sets.get(setId);
    if (!set) continue;
    for (const path of Object.keys(set.variables)) allPaths.add(path);
  }

  const total = allPaths.size;
  const result = new Map<string, { covered: number; total: number }>();
  for (const setId of participatingSetIds) {
    const set = sets.get(setId);
    if (!set) continue;
    let covered = 0;
    for (const path of allPaths) {
      if (path in set.variables) covered++;
    }
    result.set(setId, { covered, total });
  }
  return result;
}

interface ManageThemesModalProps {
  open: boolean;
  onClose: () => void;
}

export function ManageThemesModal({ open, onClose }: ManageThemesModalProps) {
  const { themes, groups, existingGroupNames, saveTheme, deleteTheme } = useThemeManagement();
  const sets = useVariableSets();

  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [creatingInGroup, setCreatingInGroup] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  function toggleGroupCollapse(groupId: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function handleSaveTheme(name: string, groupName: string, selectedSets: ThemeSetConfig[]) {
    saveTheme(editingThemeId, name, groupName, selectedSets);
    setEditingThemeId(null);
    setCreatingInGroup(null);
  }

  function handleDeleteTheme(themeId: string) {
    deleteTheme(themeId);
    if (editingThemeId === themeId) setEditingThemeId(null);
  }

  const isEditing = editingThemeId !== null || creatingInGroup !== null;
  const editingTheme = editingThemeId ? themes.get(editingThemeId) : undefined;

  const editingCoverage = useMemo(() => {
    // Find the group for the theme being edited or created
    let targetGroup: VariableThemeGroup | undefined;
    if (editingThemeId) {
      for (const group of groups.values()) {
        if (group.themeIds.includes(editingThemeId)) {
          targetGroup = group;
          break;
        }
      }
    } else if (creatingInGroup) {
      for (const group of groups.values()) {
        if (group.name === creatingInGroup) {
          targetGroup = group;
          break;
        }
      }
    }
    if (!targetGroup) return undefined;
    return computeSetCoverage(sets, targetGroup, themes);
  }, [editingThemeId, creatingInGroup, sets, groups, themes]);

  return (
    <Dialog open={open} onClose={onClose} className="w-[480px] max-h-[520px] p-0 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)]">Manage Themes</span>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      {/* Groups + themes list */}
      <div className="flex-1 overflow-y-auto px-4 py-2">
        {[...groups.values()].map((group) => (
          <ThemeGroupSection
            key={group.id}
            group={group}
            themes={themes}
            collapsed={collapsedGroups.has(group.id)}
            onToggle={() => toggleGroupCollapse(group.id)}
            onAddTheme={() => { setCreatingInGroup(group.name); setEditingThemeId(null); }}
            onEditTheme={(themeId) => { setEditingThemeId(themeId); setCreatingInGroup(null); }}
            onDeleteTheme={handleDeleteTheme}
          />
        ))}

        {groups.size === 0 && (
          <div className="text-[11px] text-[var(--foreground-muted)] py-4 text-center">
            No themes yet
          </div>
        )}

        {/* New Theme button */}
        <button
          type="button"
          className="flex items-center gap-1 h-7 px-1 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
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
          defaultGroupName={creatingInGroup ?? undefined}
          existingGroupNames={existingGroupNames}
          coverage={editingCoverage}
          onSave={handleSaveTheme}
          onCancel={() => { setEditingThemeId(null); setCreatingInGroup(null); }}
        />
      )}
    </Dialog>
  );
}
