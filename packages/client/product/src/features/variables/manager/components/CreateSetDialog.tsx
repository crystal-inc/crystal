import { useMemo, useState } from 'react';
import { X } from '@repo/ui-kit/icons';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useVariableSets } from '@/features/editor/core/variables';

interface CreateSetDialogProps {
  open: boolean;
  onCancel: () => void;
  onCreate: (name: string) => Promise<boolean>;
}

/**
 * Modal for creating a new variable set. Exposes the `/`-grouping convention
 * via a hint under the name input — otherwise users never discover that
 * naming a set `colors/light` puts it inside a `colors` folder.
 */
export function CreateSetDialog({ open, onCancel, onCreate }: CreateSetDialogProps) {
  const [name, setName] = useState('');
  const sets = useVariableSets();

  const trimmed = name.trim();
  const isEmpty = trimmed === '';
  const isDuplicate = useMemo(() => {
    if (isEmpty) return false;
    for (const [, set] of sets) {
      if (set.name === trimmed) return true;
    }
    return false;
  }, [sets, trimmed, isEmpty]);

  const canCreate = !isEmpty && !isDuplicate;

  function handleClose() {
    setName('');
    onCancel();
  }

  async function handleSubmit() {
    if (!canCreate) return;
    if (await onCreate(trimmed)) setName('');
  }

  if (!open) return null;

  return (
    <Dialog open={open} onClose={handleClose} ariaLabel="New set" closeOnOutsideClick glass={false} className="w-[360px] p-0">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-title font-medium text-[var(--foreground)]">New Set</span>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={handleClose}
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex flex-col gap-3 px-4 py-3">
        <fieldset className="flex flex-col gap-1">
          <label htmlFor="create-set-name" className="text-label text-[var(--foreground-muted)]">
            Name
          </label>
          <input
            id="create-set-name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSubmit();
              if (e.key === 'Escape') handleClose();
            }}
            placeholder="e.g. colors/light"
            className={`h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none ${
              isDuplicate ? 'ring-1 ring-red-400/50' : ''
            }`}
          />
          {isDuplicate ? (
            <span className="text-caption text-red-400/80">A set with this name already exists</span>
          ) : (
            <span className="text-caption text-[var(--foreground-muted)]">
              Use <code className="px-1 rounded-sm bg-[var(--panel-input-bg)] text-[var(--foreground)]">/</code> to group sets — e.g. <code className="px-1 rounded-sm bg-[var(--panel-input-bg)] text-[var(--foreground)]">colors/light</code> and{' '}
              <code className="px-1 rounded-sm bg-[var(--panel-input-bg)] text-[var(--foreground)]">colors/dark</code> appear under a{' '}
              <code className="px-1 rounded-sm bg-[var(--panel-input-bg)] text-[var(--foreground)]">colors</code> folder.
            </span>
          )}
        </fieldset>
      </div>

      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--panel-separator)]">
        <button
          type="button"
          className="h-7 px-3 rounded-md text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={handleClose}
        >
          Cancel
        </button>
        <button
          type="button"
          className="h-7 px-3 rounded-md text-label bg-[var(--foreground)] text-[var(--panel-bg)] font-medium disabled:opacity-40 transition-colors"
          onClick={() => void handleSubmit()}
          disabled={!canCreate}
        >
          Create
        </button>
      </div>
    </Dialog>
  );
}
