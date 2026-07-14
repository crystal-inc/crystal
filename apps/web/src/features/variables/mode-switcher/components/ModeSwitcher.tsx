import {
  useVariableCollections,
  useVariableModes,
  useActiveVariableModes,
  useVariableActions,
} from '@/features/editor/core/variables';

/** Persistent bar above the canvas for quick mode switching. Hidden when no collections exist. */
export function ModeSwitcher() {
  const collections = useVariableCollections();
  const modes = useVariableModes();
  const activeModes = useActiveVariableModes();
  const { setActiveVariableMode, clearActiveVariableMode } = useVariableActions();

  if (collections.size === 0) return null;

  return (
    <div
      className="flex items-center gap-3 px-3 py-1 border-b border-[var(--panel-separator)]"
      style={{
        background: 'var(--panel-bg)',
        backdropFilter: 'blur(8px) saturate(150%)',
        WebkitBackdropFilter: 'blur(8px) saturate(150%)',
      }}
    >
      {[...collections.entries()].map(([collectionId, collection]) => {
        const activeModeId = activeModes.get(collectionId);
        const collectionModes = collection.modeIds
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
                  clearActiveVariableMode(collectionId);
                } else {
                  setActiveVariableMode(collectionId, v);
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
