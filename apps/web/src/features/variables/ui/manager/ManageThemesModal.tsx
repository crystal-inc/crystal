import { useState, useMemo } from 'react';
import { X, Plus, ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { generateId } from '@repo/shared/utils/id';
import type { ThemeSetConfig, VariableTheme } from '@repo/engine/variables';
import { useVariableThemes, useVariableThemeGroups, useVariableActions } from '../../hooks';
import { ThemeEditForm } from './ThemeEditForm';

interface ManageThemesModalProps {
  open: boolean;
  onClose: () => void;
}

export function ManageThemesModal({ open, onClose }: ManageThemesModalProps) {
  const themes = useVariableThemes();
  const groups = useVariableThemeGroups();
  const actions = useVariableActions();

  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [creatingInGroup, setCreatingInGroup] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const existingGroupNames = useMemo(
    () => [...groups.values()].map((g) => g.name),
    [groups],
  );

  function toggleGroupCollapse(groupId: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function findOrCreateGroup(groupName: string): string {
    for (const [id, g] of groups) {
      if (g.name === groupName) return id;
    }
    const id = generateId();
    actions.addVariableThemeGroup({ id, name: groupName, themeIds: [] });
    return id;
  }

  function handleSaveTheme(name: string, groupName: string, selectedSets: ThemeSetConfig[]) {
    const groupId = findOrCreateGroup(groupName);
    const group = groups.get(groupId);

    if (editingThemeId) {
      actions.updateVariableTheme(editingThemeId, { name, group: groupName, selectedSets });
      // Move between groups if group changed
      const oldTheme = themes.get(editingThemeId);
      if (oldTheme && oldTheme.group !== groupName) {
        // Remove from old group
        for (const [gId, g] of groups) {
          if (g.themeIds.includes(editingThemeId)) {
            const newIds = g.themeIds.filter((id) => id !== editingThemeId);
            if (newIds.length === 0) actions.removeVariableThemeGroup(gId);
            else actions.updateVariableThemeGroup(gId, { themeIds: newIds });
            break;
          }
        }
        // Add to new group
        const currentGroup = groups.get(groupId);
        actions.updateVariableThemeGroup(groupId, {
          themeIds: [...(currentGroup?.themeIds ?? []), editingThemeId],
        });
      }
    } else {
      const themeId = generateId();
      actions.addVariableTheme({ id: themeId, name, group: groupName, selectedSets });
      actions.updateVariableThemeGroup(groupId, {
        themeIds: [...(group?.themeIds ?? []), themeId],
      });
    }
    setEditingThemeId(null);
    setCreatingInGroup(null);
  }

  function handleDeleteTheme(themeId: string) {
    actions.removeVariableTheme(themeId);
    for (const [gId, g] of groups) {
      if (g.themeIds.includes(themeId)) {
        const newIds = g.themeIds.filter((id) => id !== themeId);
        if (newIds.length === 0) actions.removeVariableThemeGroup(gId);
        else actions.updateVariableThemeGroup(gId, { themeIds: newIds });
        break;
      }
    }
    if (editingThemeId === themeId) setEditingThemeId(null);
  }

  const isEditing = editingThemeId !== null || creatingInGroup !== null;
  const editingTheme = editingThemeId ? themes.get(editingThemeId) : undefined;

  return (
    <Dialog open={open} onClose={onClose} backdrop className="w-[480px] max-h-[520px] p-0 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)]">Manage Themes</span>
        <button
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      {/* Groups + themes list */}
      <div className="flex-1 overflow-y-auto px-4 py-2">
        {[...groups.values()].map((group) => {
          const collapsed = collapsedGroups.has(group.id);
          return (
            <div key={group.id} className="mb-2">
              <div className="flex items-center justify-between h-7">
                <button
                  className="flex items-center gap-1 text-[11px] font-medium text-[var(--foreground)] hover:text-[var(--foreground-muted)] transition-colors"
                  onClick={() => toggleGroupCollapse(group.id)}
                >
                  {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  {group.name}
                </button>
                <button
                  className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
                  onClick={() => { setCreatingInGroup(group.name); setEditingThemeId(null); }}
                  title="Add theme to group"
                >
                  <Plus size={12} />
                </button>
              </div>
              {!collapsed && group.themeIds.map((themeId) => {
                const theme = themes.get(themeId);
                if (!theme) return null;
                return (
                  <div
                    key={themeId}
                    className="flex items-center justify-between h-7 pl-5 pr-1 rounded hover:bg-[var(--surface-hover)] group"
                  >
                    <span className="text-[11px] text-[var(--foreground)]">{theme.name}</span>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        className="px-2 h-5 rounded text-[10px] text-[var(--foreground-muted)] hover:bg-[var(--panel-input-bg)] transition-colors"
                        onClick={() => { setEditingThemeId(themeId); setCreatingInGroup(null); }}
                      >
                        Edit
                      </button>
                      <button
                        className="p-0.5 rounded text-[var(--foreground-muted)] hover:text-red-400 transition-colors"
                        onClick={() => handleDeleteTheme(themeId)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}

        {groups.size === 0 && (
          <div className="text-[11px] text-[var(--foreground-muted)] py-4 text-center">
            No themes yet
          </div>
        )}

        {/* New Theme button */}
        <button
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
          onSave={handleSaveTheme}
          onCancel={() => { setEditingThemeId(null); setCreatingInGroup(null); }}
        />
      )}
    </Dialog>
  );
}
