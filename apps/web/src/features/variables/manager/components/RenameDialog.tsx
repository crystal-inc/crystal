import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { computeUsageIndex, type RemapReport } from '@repo/engine/variables';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { useVariableActions, useVariableVersion } from '../../shared/hooks';

interface RenameDialogProps {
  open: boolean;
  setId: string;
  oldPath: string;
  defaultNewPath?: string;
  onCommitted?: (report: RemapReport) => void;
  onClose: () => void;
}

/**
 * Dialog shown when the user renames a variable that has consumers.
 * Lets the user choose whether to update all usages (recommended) or leave
 * them pointing at the old (now-missing) path.
 *
 * Single undo checkpoint — the underlying `renameVariable` store action
 * wraps everything in one history capture.
 */
export function RenameDialog({
  open,
  setId,
  oldPath,
  defaultNewPath,
  onCommitted,
  onClose,
}: RenameDialogProps) {
  const [newPath, setNewPath] = useState(defaultNewPath ?? oldPath);
  const [updateConsumers, setUpdateConsumers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { renameVariable } = useVariableActions();

  const v = useVariableVersion();
  const usage = useMemo(() => {
    const ws = useWorkspaceStore.getState().workspace;
    if (!ws) return null;
    const pages = [...ws.getPages()].map((p) => ({ id: p.id, graph: p.graph }));
    return computeUsageIndex(ws.variableStore, null, pages).get(oldPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- wsVersion captures all variable mutations
  }, [oldPath, v]);

  const nodeCount = usage?.byCategory.nodeCount ?? 0;
  const varCount =
    (usage?.byCategory.variableRefCount ?? 0) +
    (usage?.byCategory.variableExpressionCount ?? 0) +
    (usage?.byCategory.compositeFieldCount ?? 0);
  const hasConsumers = nodeCount + varCount > 0;

  function handleCommit() {
    const trimmed = newPath.trim();
    if (!trimmed || trimmed === oldPath) {
      onClose();
      return;
    }
    const report = renameVariable(setId, oldPath, trimmed, { updateConsumers });
    if (report.conflict) {
      setError(`A variable at "${trimmed}" already exists`);
      return;
    }
    onCommitted?.(report);
    onClose();
  }

  if (!open) return null;

  return (
    <Dialog open={open} onClose={onClose} className="w-[400px] p-0">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)] truncate">
          Rename &ldquo;{oldPath}&rdquo;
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
          <label className="text-[11px] text-[var(--foreground-muted)]">New path</label>
          <input
            autoFocus
            value={newPath}
            onChange={(e) => {
              setNewPath(e.target.value);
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

        {hasConsumers && (
          <fieldset className="flex flex-col gap-2">
            <div className="text-[11px] text-[var(--foreground-muted)] flex flex-col gap-0.5">
              <span>Found:</span>
              {nodeCount > 0 && (
                <span>
                  {'\u2022'} {nodeCount} node binding{nodeCount === 1 ? '' : 's'}
                </span>
              )}
              {varCount > 0 && (
                <span>
                  {'\u2022'} {varCount} variable reference{varCount === 1 ? '' : 's'}
                </span>
              )}
            </div>
            <label className="flex items-center gap-2 text-[11px] text-[var(--foreground)] cursor-pointer">
              <input
                type="radio"
                checked={updateConsumers}
                onChange={() => setUpdateConsumers(true)}
              />
              <span>
                Update all usages{' '}
                <span className="text-[var(--foreground-muted)]">(recommended)</span>
              </span>
            </label>
            <label className="flex items-center gap-2 text-[11px] text-[var(--foreground)] cursor-pointer">
              <input
                type="radio"
                checked={!updateConsumers}
                onChange={() => setUpdateConsumers(false)}
              />
              <span>Rename only &mdash; leave usages broken</span>
            </label>
          </fieldset>
        )}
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
