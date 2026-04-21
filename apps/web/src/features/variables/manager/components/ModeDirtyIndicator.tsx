import { useState } from 'react';
import { Save, Undo2 } from 'lucide-react';
import { useIsModeModified, useVariableModes } from '../../shared/hooks';
import { SaveModesDialog } from './SaveModesDialog';

export function ModeDirtyIndicator() {
  const { modified, activeModeIds, save, revert } = useIsModeModified();
  const modes = useVariableModes();
  const [showSaveDialog, setShowSaveDialog] = useState(false);

  if (!modified || activeModeIds.length === 0) return null;

  const label =
    activeModeIds.length === 1
      ? modes.get(activeModeIds[0]!)?.name ?? 'Mode'
      : `${activeModeIds.length} modes`;

  function handleSaveClick() {
    // Single active mode → commit directly (no dialog).
    // Multiple active modes → ask user which ones to save to (they may have
    // meant the changes for only one).
    if (activeModeIds.length > 1) {
      setShowSaveDialog(true);
    } else {
      save();
    }
  }

  return (
    <>
      <div
        className="flex items-center gap-1 px-1.5 py-1 text-[11px] rounded-md bg-[var(--surface-hover)]"
        title={`${label} · Modified — unsaved changes to set statuses`}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-yellow-400" />
        <button
          type="button"
          onClick={handleSaveClick}
          className="p-0.5 rounded hover:bg-[var(--panel-input-bg)] text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
          title={activeModeIds.length > 1 ? 'Save to selected modes…' : `Save to ${label}`}
        >
          <Save size={12} />
        </button>
        <button
          type="button"
          onClick={revert}
          className="p-0.5 rounded hover:bg-[var(--panel-input-bg)] text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
          title="Revert to this mode's saved statuses"
        >
          <Undo2 size={12} />
        </button>
      </div>

      <SaveModesDialog
        open={showSaveDialog}
        activeModeIds={activeModeIds}
        onCancel={() => setShowSaveDialog(false)}
        onConfirm={(targets) => {
          save(targets);
          setShowSaveDialog(false);
        }}
      />
    </>
  );
}
