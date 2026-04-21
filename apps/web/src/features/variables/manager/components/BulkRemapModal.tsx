import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useVariableSet, useVariableActions } from '../../shared/hooks';

interface BulkRemapModalProps {
  open: boolean;
  setId: string;
  onClose: () => void;
}

/**
 * Bulk path-prefix rewrite across the active set. Drives the existing
 * `renameVariable` engine action in batch — each match is rewritten
 * individually with `updateConsumers: true` so references (other variables +
 * node bindings) follow along.
 *
 * Matches any variable whose path contains `find` as a substring. Simple
 * string replacement — regex mode is a follow-up.
 */
export function BulkRemapModal({ open, setId, onClose }: BulkRemapModalProps) {
  const set = useVariableSet(setId);
  const { renameVariable } = useVariableActions();
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');

  const affected = useMemo(() => {
    if (!set || !find.trim()) return [] as Array<{ oldPath: string; newPath: string }>;
    const needle = find.trim();
    const repl = replace.trim();
    return Object.keys(set.variables)
      .filter((p) => p.includes(needle))
      .map((oldPath) => ({
        oldPath,
        newPath: oldPath.split(needle).join(repl),
      }))
      .filter((m) => m.oldPath !== m.newPath);
  }, [set, find, replace]);

  function commit() {
    for (const { oldPath, newPath } of affected) {
      renameVariable(setId, oldPath, newPath, { updateConsumers: true });
    }
    onClose();
  }

  if (!open) return null;

  return (
    <Dialog open={open} onClose={onClose} className="w-[460px] p-0">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)]">Bulk Remap</span>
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
        <label className="flex flex-col gap-1 text-[11px]">
          <span className="text-[var(--foreground-muted)]">Find (substring match)</span>
          <input
            autoFocus
            value={find}
            onChange={(e) => setFind(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
            }}
            placeholder="colors."
            className="h-7 px-2 rounded-md text-[12px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-[11px]">
          <span className="text-[var(--foreground-muted)]">Replace with</span>
          <input
            value={replace}
            onChange={(e) => setReplace(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
            }}
            placeholder="brand."
            className="h-7 px-2 rounded-md text-[12px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
          />
        </label>

        <div className="flex flex-col gap-1 text-[11px] max-h-[240px] overflow-y-auto border border-[var(--panel-separator)] rounded-md p-2">
          {affected.length === 0 ? (
            <span className="text-[var(--foreground-muted)]">No matches</span>
          ) : (
            affected.map(({ oldPath, newPath }) => (
              <div key={oldPath} className="flex items-center gap-1.5 font-mono">
                <span className="text-[var(--foreground-muted)] line-through truncate">{oldPath}</span>
                <span className="text-[var(--foreground-muted)] shrink-0">&rarr;</span>
                <span className="text-[var(--foreground)] truncate">{newPath}</span>
              </div>
            ))
          )}
        </div>

        <span className="text-[11px] text-[var(--foreground-muted)]">
          {affected.length} variable{affected.length === 1 ? '' : 's'} will be renamed. Consumers
          (other variables + node bindings) will be updated automatically.
        </span>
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
          disabled={affected.length === 0}
          className="h-7 px-3 rounded-md text-[11px] bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors disabled:opacity-40"
          onClick={commit}
        >
          Remap {affected.length}
        </button>
      </div>
    </Dialog>
  );
}
