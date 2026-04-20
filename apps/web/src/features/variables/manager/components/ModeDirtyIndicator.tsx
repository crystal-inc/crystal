import { useIsModeModified, useVariableModes } from '../../shared/hooks';

export function ModeDirtyIndicator() {
  const { modified, activeModeId, save, revert } = useIsModeModified();
  const modes = useVariableModes();
  if (!modified || !activeModeId) return null;

  const mode = modes.get(activeModeId);
  const modeName = mode?.name ?? 'Mode';

  return (
    <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] rounded-md bg-[var(--surface-hover)] text-[var(--foreground-muted)]">
      <span className="flex items-center gap-1">
        <span className="w-1.5 h-1.5 rounded-full bg-yellow-400" />
        <span className="font-medium text-[var(--foreground)]">{modeName}</span>
        <span> · Modified</span>
      </span>
      <button
        type="button"
        onClick={save}
        className="px-2 py-0.5 rounded-md text-[10px] bg-[var(--panel-input-bg)] hover:bg-[var(--foreground)]/10 transition-colors"
        title="Overwrite this mode with current set statuses"
      >
        Save
      </button>
      <button
        type="button"
        onClick={revert}
        className="px-2 py-0.5 rounded-md text-[10px] hover:bg-[var(--panel-input-bg)] transition-colors"
        title="Discard changes and revert to this mode's saved statuses"
      >
        Revert
      </button>
    </div>
  );
}
