import { useMemo, useState } from 'react';
import { X } from '@repo/ui-kit/icons';
import type { TokenBatchRenameFailure } from '@repo/engine/tokens';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useTokenSet, useTokenActions } from '@/features/editor/core/tokens';

interface BulkRemapModalProps {
  open: boolean;
  setId: string;
  onClose: () => void;
}

interface RemapPath {
  readonly oldPath: string;
  readonly newPath: string;
}

interface BulkRemapFailureState {
  readonly report: TokenBatchRenameFailure;
  readonly affected: readonly RemapPath[];
}

interface BulkRemapFailurePresentation {
  readonly message: string;
  readonly paths?: readonly RemapPath[];
}

function assertNever(value: never): never {
  throw new Error(`Unhandled bulk remap failure: ${String(value)}`);
}

function presentFailure({ report, affected }: BulkRemapFailureState): BulkRemapFailurePresentation {
  const reason = report.reason;

  switch (reason) {
    case 'TokenNameConflict':
      return {
        message: `${affected.length} path${affected.length === 1 ? '' : 's'} skipped — target already exists:`,
        paths: affected,
      };
    case 'InvalidName':
      return { message: report.validationError };
    case 'Missing':
      return { message: 'A source Token no longer exists.' };
    case 'TokenLocationConflict':
      return { message: 'A source Token has conflicting locations.' };
    case 'StaleSource':
      return { message: 'A source Token changed before the remap was applied.' };
    case 'DestinationMissing':
      return { message: 'The destination Token Set no longer exists.' };
    case 'DuplicateToken':
      return { message: 'The remap contains the same Token more than once.' };
    default:
      return assertNever(reason);
  }
}

/**
 * Bulk path-prefix rewrite across one Token Set. Drives the canonical batch
 * rename command, so references — other Tokens' sources and node Property
 * sources alike — follow along, and a plan that cannot land atomically is
 * reported here rather than half-applied.
 *
 * Matches any Token whose path contains `find` as a substring. Simple
 * string replacement — regex mode is a follow-up.
 *
 * It is a SELF-CONTAINED modal: `open` / `setId` / `onClose` and nothing else,
 * so whichever surface offers the verb — the panel's tools menu today, the
 * Settings surface next — hosts it by rendering it. That is why the whole unit
 * moved here intact rather than being split into a headless core and a shell:
 * the modal IS the seam, and a headless half would have no second consumer.
 */
export function BulkRemapModal({ open, setId, onClose }: BulkRemapModalProps) {
  const set = useTokenSet(setId);
  const { bulkRenameTokens } = useTokenActions();
  const [failure, setFailure] = useState<BulkRemapFailureState | null>(null);
  const [unexpectedError, setUnexpectedError] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');

  const affected = useMemo(() => {
    if (!set || !find.trim()) return [] as Array<{ oldPath: string; newPath: string }>;
    const needle = find.trim();
    const repl = replace.trim();
    return [...set.tokens.values()]
      .map((token) => token.path ?? token.name)
      .filter((p) => p.includes(needle))
      .map((oldPath) => ({
        oldPath,
        newPath: oldPath.split(needle).join(repl),
      }))
      .filter((m) => m.oldPath !== m.newPath);
  }, [set, find, replace]);

  async function commit() {
    try {
      const report = await bulkRenameTokens(setId, affected);
      if (!report.ok) {
        // Leave the dialog open so the user can correct the complete atomic plan.
        setFailure({ report, affected });
        setUnexpectedError(null);
        return;
      }
      onClose();
    } catch {
      setFailure(null);
      setUnexpectedError('Bulk remap failed. Please try again.');
    }
  }

  if (!open) return null;

  const failurePresentation = failure ? presentFailure(failure) : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      ariaLabel="Bulk remap tokens"
      closeOnOutsideClick
      className="w-[460px] p-0"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-title font-medium text-[var(--foreground)]">Bulk Remap</span>
        <button
          type="button"
          aria-label="Close Bulk Remap"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors shrink-0"
          onClick={onClose}
        >
          <X aria-hidden="true" size={14} />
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
            affected.map(({ oldPath, newPath }, index) => (
              <div
                key={`${oldPath}:${newPath}:${index}`}
                className="flex items-center gap-1.5 font-mono"
              >
                <span className="text-[var(--foreground-muted)] line-through truncate">
                  {oldPath}
                </span>
                <span className="text-[var(--foreground-muted)] shrink-0">&rarr;</span>
                <span className="text-[var(--foreground)] truncate">{newPath}</span>
              </div>
            ))
          )}
        </div>

        <span className="text-label text-[var(--foreground-muted)]">
          {affected.length} token{affected.length === 1 ? '' : 's'} will be renamed. Consumers
          (other tokens + node bindings) will be updated automatically.
        </span>

        {failurePresentation && (
          <div className="flex flex-col gap-1 text-label p-2 rounded-md bg-red-500/10 border border-red-400/30">
            <span className="text-red-400">{failurePresentation.message}</span>
            {failurePresentation.paths?.map(({ oldPath, newPath }, index) => (
              <div
                key={`${oldPath}:${newPath}:${index}`}
                className="flex items-center gap-1.5 font-mono text-caption text-red-400/80"
              >
                <span className="truncate">{oldPath}</span>
                <span className="shrink-0">&rarr;</span>
                <span className="truncate">{newPath}</span>
              </div>
            ))}
          </div>
        )}
        {unexpectedError && (
          <div className="text-label p-2 rounded-md bg-red-500/10 border border-red-400/30 text-red-400">
            {unexpectedError}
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
