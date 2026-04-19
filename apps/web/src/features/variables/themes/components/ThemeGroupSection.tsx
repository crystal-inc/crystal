import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import type { VariableTheme, VariableThemeGroup } from '@repo/engine/variables';

interface ThemeGroupSectionProps {
  group: VariableThemeGroup;
  themes: ReadonlyMap<string, VariableTheme>;
  collapsed: boolean;
  onToggle: () => void;
  onAddTheme: () => void;
  onEditTheme: (themeId: string) => void;
  onDeleteTheme: (themeId: string) => void;
}

export function ThemeGroupSection({
  group,
  themes,
  collapsed,
  onToggle,
  onAddTheme,
  onEditTheme,
  onDeleteTheme,
}: ThemeGroupSectionProps) {
  return (
    <div className="mb-2">
      <div className="flex items-center justify-between h-7">
        <button
          type="button"
          className="flex items-center gap-1 text-[11px] font-medium text-[var(--foreground)] hover:text-[var(--foreground-muted)] transition-colors"
          onClick={onToggle}
        >
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          {group.name}
        </button>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onAddTheme}
          title="Add theme to group"
        >
          <Plus size={12} />
        </button>
      </div>
      {!collapsed &&
        group.themeIds.map((themeId) => {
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
                  type="button"
                  className="px-2 h-5 rounded text-[10px] text-[var(--foreground-muted)] hover:bg-[var(--panel-input-bg)] transition-colors"
                  onClick={() => onEditTheme(themeId)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="p-0.5 rounded text-[var(--foreground-muted)] hover:text-red-400 transition-colors"
                  onClick={() => onDeleteTheme(themeId)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          );
        })}
    </div>
  );
}
