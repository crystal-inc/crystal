import {
  useThemeGroups,
  useThemes,
  useActiveThemes,
  useTokenActions,
} from '@/features/editor/core/tokens';

/** Persistent bar above the canvas for quick theme switching. Hidden when no themeGroups exist. */
export function ThemeSwitcher() {
  const themeGroups = useThemeGroups();
  const themes = useThemes();
  const activeThemes = useActiveThemes();
  const { selectTheme, unselectTheme } = useTokenActions();

  if (themeGroups.size === 0) return null;

  return (
    <div className="pointer-events-auto flex items-center gap-3 px-3 py-1">
      {[...themeGroups.entries()].map(([groupId, group]) => {
        const activeModeId = activeThemes.get(groupId);
        const collectionModes = group.themeIds
          .map((id) => themes.get(id))
          .filter((t): t is NonNullable<typeof t> => t != null);

        if (collectionModes.length === 0) return null;

        return (
          <div key={groupId} className="flex items-center gap-1.5">
            <span className="text-caption text-[var(--foreground-muted)]">{group.name}:</span>
            <select
              value={activeModeId ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                if (v === '') {
                  unselectTheme(groupId);
                } else {
                  selectTheme(groupId, v);
                }
              }}
              className="h-5 px-1 rounded text-caption bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
            >
              <option value="">None</option>
              {collectionModes.map((theme) => (
                <option key={theme.id} value={theme.id}>{theme.name}</option>
              ))}
            </select>
          </div>
        );
      })}
    </div>
  );
}
