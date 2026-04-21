import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { useVariableActions, useVariableVersion } from '../../shared/hooks';

interface GroupRenameDialogProps {
  open: boolean;
  setId: string;
  oldPrefix: string;
  onClose: () => void;
}

/**
 * Renames every variable under a dot-path prefix. Uses the engine's
 * `renameVariable` per-path so consumers (other variables + node bindings)
 * get rewritten too.
 */
export function GroupRenameDialog({
  open,
  setId,
  oldPrefix,
  onClose,
}: GroupRenameDialogProps) {
  const [newPrefix, setNewPrefix] = useState(oldPrefix);
  const [error, setError] = useState<string | null>(null);
  const { renameVariableGroup } = useVariableActions();

  // Count matching variables to display to the user — re-reads on wsVersion.
  const v = useVariableVersion();
  const matchCount = useMemo(() => {
    const ws = useWorkspaceStore.getState().workspace;
    if (!ws) return 0;
    const variableSet = ws.variableStore.getSet(setId);
    if (!variableSet) return 0;
    return Object.keys(variableSet.variables).filter(
      (p) => p === oldPrefix || p.startsWith(oldPrefix + '.'),
    ).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setId, oldPrefix, v]);

  function handleCommit() {
    const trimmed = newPrefix.trim();
    if (!trimmed || trimmed === oldPrefix) {
      onClose();
      return;
    }
    // Guard against collisions with existing paths that don't belong to the
    // group being renamed.
    const ws = useWorkspaceStore.getState().workspace;
    const variableSet = ws?.variableStore.getSet(setId);
    if (variableSet) {
      const wouldCollide = Object.keys(variableSet.variables).some((p) => {
        const inOldGroup = p === oldPrefix || p.startsWith(oldPrefix + '.');
        if (inOldGroup) return false;
        return p === trimmed || p.startsWith(trimmed + '.');
      });
      if (wouldCollide) {
        setError(`Variables already exist under "${trimmed}"`);
        return;
      }
    }

    renameVariableGroup(setId, oldPrefix, trimmed);
    onClose();
  }

  if (!open) return null;

  return (
    <Dialog open={open} onClose={onClose} closeOnOutsideClick glass={false} className="w-[400px] p-0">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)] truncate">
          Rename group &ldquo;{oldPrefix}&rdquo;
        </span>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors shrink-0"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      {/* Body */}
      <div className="flex flex-col gap-3 px-4 py-3">
        <fieldset className="flex flex-col gap-1">
          <label className="text-[11px] text-[var(--foreground-muted)]">New prefix</label>
          <input
            autoFocus
            value={newPrefix}
            onChange={(e) => {
              setNewPrefix(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCommit();
              if (e.key === 'Escape') onClose();
            }}
            className={`h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none ${
              error ? 'ring-1 ring-red-400/50' : ''
            }`}
          />
          {error && <span className="text-[10px] text-red-400/80">{error}</span>}
        </fieldset>

        <div className="text-[11px] text-[var(--foreground-muted)]">
          {matchCount === 0
            ? 'No variables match this prefix.'
            : `Will rename ${matchCount} variable${matchCount === 1 ? '' : 's'} and update all usages.`}
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--panel-separator)]">
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors"
          onClick={handleCommit}
        >
          Rename
        </button>
      </div>
    </Dialog>
  );
}
