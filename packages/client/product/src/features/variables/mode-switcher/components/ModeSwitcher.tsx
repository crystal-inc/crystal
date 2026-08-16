import {
  useThemeGroups,
  useThemes,
  useActiveThemes,
  useTokenActions,
} from '@/features/editor/core/variables';

/** Persistent bar above the canvas for quick mode switching. Hidden when no collections exist. */
export function ModeSwitcher() {
  const collections = useThemeGroups();
  const modes = useThemes();
  const activeModes = useActiveThemes();
  const { selectTheme, unselectTheme } = useTokenActions();

  if (collections.size === 0) return null;

  return (
    <div className="pointer-events-auto flex items-center gap-3 px-3 py-1">
      {[...collections.entries()].map(([collectionId, collection]) => {
        const activeModeId = activeModes.get(collectionId);
        const collectionModes = collection.themeIds
          .map((id) => modes.get(id))
          .filter((t): t is NonNullable<typeof t> => t != null);

        if (collectionModes.length === 0) return null;

        return (
          <div key={collectionId} className="flex items-center gap-1.5">
            <span className="text-caption text-[var(--foreground-muted)]">{collection.name}:</span>
            <select
              value={activeModeId ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                if (v === '') {
                  unselectTheme(collectionId);
                } else {
                  selectTheme(collectionId, v);
                }
              }}
              className="h-5 px-1 rounded text-caption bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
            >
              <option value="">None</option>
              {collectionModes.map((mode) => (
                <option key={mode.id} value={mode.id}>{mode.name}</option>
              ))}
            </select>
          </div>
        );
      })}
    </div>
  );
}
