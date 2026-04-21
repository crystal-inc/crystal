import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useVariableModes } from '../../shared/hooks';

interface SaveModesDialogProps {
  open: boolean;
  activeModeIds: readonly string[];
  onCancel: () => void;
  onConfirm: (targetModeIds: readonly string[]) => void;
}

/**
 * Shown when the user clicks "Save" on the Mode Modified indicator and
 * there are 2+ active modes across collections. Lets them choose which
 * modes receive the current live set-statuses — defaults to all.
 *
 * With a single active mode we skip the dialog entirely and save directly.
 */
export function SaveModesDialog({ open, activeModeIds, onCancel, onConfirm }: SaveModesDialogProps) {
  const modes = useVariableModes();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(activeModeIds));

  // Reset selection every time the dialog opens so stale IDs don't persist
  // between openings.
  useEffect(() => {
    if (open) setSelected(new Set(activeModeIds));
  }, [open, activeModeIds]);

  if (!open) return null;

  function toggle(modeId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(modeId)) next.delete(modeId);
      else next.add(modeId);
      return next;
    });
  }

  function handleConfirm() {
    onConfirm([...selected]);
  }

  return (
    <Dialog open={open} onClose={onCancel} closeOnOutsideClick glass={false} className="w-[400px] p-0">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)]">Save to modes</span>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onCancel}
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex flex-col gap-2 px-4 py-3">
        <span className="text-[11px] text-[var(--foreground-muted)]">
          Current set statuses will be written into the selected modes.
        </span>
        <div className="flex flex-col gap-1">
          {activeModeIds.map((modeId) => {
            const mode = modes.get(modeId);
            if (!mode) return null;
            const checked = selected.has(modeId);
            return (
              <label
                key={modeId}
                className="flex items-center gap-2 px-2 py-1.5 rounded-md text-[12px] text-[var(--foreground)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(modeId)}
                />
                <span className="truncate">{mode.name}</span>
                {mode.group && (
                  <span className="ml-auto text-[10px] text-[var(--foreground-muted)] shrink-0">
                    {mode.group}
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--panel-separator)]">
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={selected.size === 0}
          className="h-7 px-3 rounded-md text-[11px] bg-[var(--foreground)] text-[var(--panel-bg)] font-medium disabled:opacity-40 transition-colors"
          onClick={handleConfirm}
        >
          Save to {selected.size}
        </button>
      </div>
    </Dialog>
  );
}
