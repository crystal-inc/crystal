import { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { VariableType } from '@repo/engine/variables';
import { useVariableSets } from '../../hooks';
import { SetsSidebar } from './SetsSidebar';
import { ThemeSelector } from './ThemeSelector';
import { VariableList } from './VariableList';
import { EditVariableModal } from './EditVariableModal';

interface VariableManagerProps {
  open: boolean;
  onClose: () => void;
}

export function VariableManager({ open, onClose }: VariableManagerProps) {
  const sets = useVariableSets();
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [creatingType, setCreatingType] = useState<VariableType | null>(null);

  // Auto-select first set if none selected (or selected set was deleted)
  useEffect(() => {
    if (selectedSetId && sets.has(selectedSetId)) return;
    const firstId = sets.keys().next().value ?? null;
    setSelectedSetId(firstId);
  }, [sets, selectedSetId]);

  const showEditModal = editingPath !== null || creatingType !== null;

  return (
    <Dialog open={open} onClose={onClose} backdrop className="w-[720px] h-[520px] p-0 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)]">Variables</span>
        <div className="flex items-center gap-2">
          <ThemeSelector />
          <button
            className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-1 min-h-0">
        <SetsSidebar selectedSetId={selectedSetId} onSelectSet={setSelectedSetId} />

        <div className="flex-1 overflow-y-auto">
          {selectedSetId ? (
            <VariableList
              setId={selectedSetId}
              onEditVariable={setEditingPath}
              onCreateVariable={setCreatingType}
            />
          ) : (
            <div className="flex items-center justify-center h-full text-[11px] text-[var(--foreground-muted)]">
              No variable sets
            </div>
          )}
        </div>
      </div>

      {/* Edit / Create modal (stub) */}
      {showEditModal && selectedSetId && (
        <EditVariableModal
          setId={selectedSetId}
          editPath={editingPath}
          defaultType={creatingType}
          onClose={() => {
            setEditingPath(null);
            setCreatingType(null);
          }}
        />
      )}
    </Dialog>
  );
}
