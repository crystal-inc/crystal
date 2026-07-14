import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useVariableSet, useVariableActions } from '@/features/editor/core/variables';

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
  const { bulkRenameVariables } = useVariableActions();
  const [conflicts, setConflicts] = useState<Array<{ oldPath: string; newPath: string }>>([]);
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');

  const affected = useMemo(() => {
    if (!set || !find.trim()) return [] as Array<{ oldPath: string; newPath: string }>;
    const needle = find.trim();
    const repl = replace.trim();
    return Object.values(set.variables)
      .map((variable) => variable.path ?? variable.name)
      .filter((p) => p.includes(needle))
      .map((oldPath) => ({
        oldPath,
        newPath: oldPath.split(needle).join(repl),
      }))
      .filter((m) => m.oldPath !== m.newPath);
  }, [set, find, replace]);

  async function commit() {
    const report = await bulkRenameVariables(setId, affected);
    if (report.conflicts.length > 0) {
      // Leave the dialog open so the user can see which paths clashed and
      // adjust the Find/Replace inputs. Successful renames are already
      // committed as part of the same batch — the engine skipped only the
      // conflicting pairs.
      setConflicts(report.conflicts);
      return;
    }
    onClose();
  }

  if (!open) return null;

  return (
    <Dialog open={open} onClose={onClose} ariaLabel="Bulk remap variables" closeOnOutsideClick glass={false} className="w-[460px] p-0">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-title font-medium text-[var(--foreground)]">Bulk Remap</span>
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
        <label className="flex flex-col gap-1 text-label">
          <span className="text-[var(--foreground-muted)]">Find (substring match)</span>
          <input
            autoFocus
            value={find}
            onChange={(e) => setFind(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
            }}
            placeholder="colors."
            className="h-7 px-2 rounded-md text-section-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-label">
          <span className="text-[var(--foreground-muted)]">Replace with</span>
          <input
            value={replace}
            onChange={(e) => setReplace(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
            }}
            placeholder="brand."
            className="h-7 px-2 rounded-md text-section-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
          />
        </label>

        <div className="flex flex-col gap-1 text-label max-h-[240px] overflow-y-auto border border-[var(--panel-separator)] rounded-md p-2">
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

        <span className="text-label text-[var(--foreground-muted)]">
          {affected.length} variable{affected.length === 1 ? '' : 's'} will be renamed. Consumers
          (other variables + node bindings) will be updated automatically.
        </span>

        {conflicts.length > 0 && (
          <div className="flex flex-col gap-1 text-label p-2 rounded-md bg-red-500/10 border border-red-400/30">
            <span className="text-red-400">
              {conflicts.length} path{conflicts.length === 1 ? '' : 's'} skipped — target already exists:
            </span>
            {conflicts.map(({ oldPath, newPath }) => (
              <div key={oldPath} className="flex items-center gap-1.5 font-mono text-caption text-red-400/80">
                <span className="truncate">{oldPath}</span>
                <span className="shrink-0">&rarr;</span>
                <span className="truncate">{newPath}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--panel-separator)]">
        <button
          type="button"
          className="h-7 px-3 rounded-md text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={affected.length === 0}
          className="h-7 px-3 rounded-md text-label bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors disabled:opacity-40"
          onClick={commit}
        >
          Remap {affected.length}
        </button>
      </div>
    </Dialog>
  );
}
