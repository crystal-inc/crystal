import {
  useVariableThemeGroups,
  useVariableThemes,
  useActiveVariableThemes,
  useVariableActions,
} from '../../shared/hooks';

/** Persistent bar above the canvas for quick theme switching. Hidden when no theme groups exist. */
export function ThemeSwitcher() {
  const groups = useVariableThemeGroups();
  const themes = useVariableThemes();
  const activeThemes = useActiveVariableThemes();
  const { setActiveVariableTheme } = useVariableActions();

  if (groups.size === 0) return null;

  return (
    <div
      className="flex items-center gap-3 px-3 py-1 border-b border-[var(--panel-separator)]"
      style={{
        background: 'var(--panel-bg)',
        backdropFilter: 'blur(8px) saturate(150%)',
        WebkitBackdropFilter: 'blur(8px) saturate(150%)',
      }}
    >
      {[...groups.entries()].map(([groupId, group]) => {
        const activeThemeId = activeThemes.get(groupId);
        const groupThemes = group.themeIds
          .map((id) => themes.get(id))
          .filter((t): t is NonNullable<typeof t> => t != null);

        if (groupThemes.length === 0) return null;

        return (
          <div key={groupId} className="flex items-center gap-1.5">
            <span className="text-[10px] text-[var(--foreground-muted)]">{group.name}:</span>
            <select
              value={activeThemeId ?? ''}
              onChange={(e) => setActiveVariableTheme(groupId, e.target.value)}
              className="h-5 px-1 rounded text-[10px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
            >
              {groupThemes.map((theme) => (
                <option key={theme.id} value={theme.id}>{theme.name}</option>
              ))}
            </select>
          </div>
        );
      })}
    </div>
  );
}
