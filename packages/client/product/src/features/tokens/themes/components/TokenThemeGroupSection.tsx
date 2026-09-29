import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import type { TokenTheme, TokenThemeGroup } from '@repo/engine/tokens';
import { InlineRenameInput } from '../../shared/components/InlineRenameInput';

interface TokenThemeGroupSectionProps {
  group: TokenThemeGroup;
  themes: ReadonlyMap<string, TokenTheme>;
  collapsed: boolean;
  onToggle: () => void;
  onAddTokenTheme: () => void;
  onEditTokenTheme: (themeId: string) => void;
  onDeleteTokenTheme: (themeId: string) => void;
  /** Commit a new Group name. Already trimmed; an unchanged name is ignored. */
  onRenameGroup: (name: string) => void;
  onDeleteGroup: () => void;
}

export function TokenThemeGroupSection({
  group,
  themes,
  collapsed,
  onToggle,
  onAddTokenTheme,
  onEditTokenTheme,
  onDeleteTokenTheme,
  onRenameGroup,
  onDeleteGroup,
}: TokenThemeGroupSectionProps) {
  const [renaming, setRenaming] = useState(false);

  if (renaming) {
    return (
      <div className="mb-2">
        <InlineRenameInput
          aria-label="Theme group name"
          name={group.name}
          onCommit={(next) => {
            if (next && next !== group.name) onRenameGroup(next);
            setRenaming(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="mb-2">
      <div className="flex items-center justify-between h-7">
        {/* The Group's own verbs live here: the panel shows one summary
            control, so this modal is the only surface with a Group row. */}
        <ContextMenu>
          <ContextMenu.Trigger>
            <button
              type="button"
              aria-label={`Theme group: ${group.name}`}
              className="flex items-center gap-1 text-label font-medium text-[var(--foreground)] hover:text-[var(--foreground-muted)] transition-colors"
              onClick={onToggle}
            >
              {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              {group.name}
            </button>
          </ContextMenu.Trigger>
          <ContextMenu.Content>
            <ContextMenu.Item onSelect={() => setRenaming(true)}>
              Rename
            </ContextMenu.Item>
            <ContextMenu.Separator />
            <ContextMenu.Item destructive onSelect={onDeleteGroup}>
              Delete
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onAddTokenTheme}
          title="Add Theme to this Theme Group"
        >
          <Plus size={12} />
        </button>
      </div>
      {!collapsed &&
        group.themeIds.map((themeId) => {
          const tokenTheme = themes.get(themeId);
          if (!tokenTheme) return null;
          return (
            <div
              key={themeId}
              className="flex items-center justify-between h-7 pl-5 pr-1 rounded hover:bg-[var(--surface-hover)] group"
            >
              <span className="text-label text-[var(--foreground)]">{tokenTheme.name}</span>
              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  className="px-2 h-5 rounded text-caption text-[var(--foreground-muted)] hover:bg-[var(--panel-input-bg)] transition-colors"
                  onClick={() => onEditTokenTheme(themeId)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  aria-label={`Delete theme ${tokenTheme.name}`}
                  title={`Delete theme ${tokenTheme.name}`}
                  className="p-0.5 rounded text-[var(--foreground-muted)] hover:text-red-400 transition-colors"
                  onClick={() => onDeleteTokenTheme(themeId)}
                >
                  <Trash2 aria-hidden="true" size={12} />
                </button>
              </div>
            </div>
          );
        })}
    </div>
  );
}
