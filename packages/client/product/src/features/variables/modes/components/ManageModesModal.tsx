import { useState, useMemo } from 'react';
import { X, Plus } from '@repo/ui-kit/icons';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { ModeSetConfig, VariableCollection } from '@repo/engine/variables';
import { useVariableSets } from '@/features/editor/core/variables';
import { useModeManagement } from '../hooks/useModeManagement';
import { ModeEditForm } from './ModeEditForm';
import { CollectionSection } from './CollectionSection';
import { computeSetCoverage } from '../../shared/domain/coverage';

interface ManageModesModalProps {
  open: boolean;
  onClose: () => void;
}

export function ManageModesModal({ open, onClose }: ManageModesModalProps) {
  const { modes, collections, existingCollectionNames, saveMode, deleteMode } = useModeManagement();
  const sets = useVariableSets();

  const [editingModeId, setEditingModeId] = useState<string | null>(null);
  const [creatingInCollection, setCreatingInCollection] = useState<string | null>(null);
  const [collapsedCollections, setCollapsedCollections] = useState<Set<string>>(new Set());

  function toggleCollectionCollapse(collectionId: string) {
    setCollapsedCollections((prev) => {
      const next = new Set(prev);
      if (next.has(collectionId)) next.delete(collectionId);
      else next.add(collectionId);
      return next;
    });
  }

  function handleSaveMode(name: string, collectionName: string, selectedSets: ModeSetConfig[]) {
    saveMode(editingModeId, name, collectionName, selectedSets);
    setEditingModeId(null);
    setCreatingInCollection(null);
  }

  function handleDeleteMode(modeId: string) {
    deleteMode(modeId);
    if (editingModeId === modeId) setEditingModeId(null);
  }

  const isEditing = editingModeId !== null || creatingInCollection !== null;
  const editingMode = editingModeId ? modes.get(editingModeId) : undefined;

  const editingCoverage = useMemo(() => {
    // Find the collection for the mode being edited or created
    let targetCollection: VariableCollection | undefined;
    if (editingModeId) {
      for (const collection of collections.values()) {
        if (collection.modeIds.includes(editingModeId)) {
          targetCollection = collection;
          break;
        }
      }
    } else if (creatingInCollection) {
      for (const collection of collections.values()) {
        if (collection.name === creatingInCollection) {
          targetCollection = collection;
          break;
        }
      }
    }
    if (!targetCollection) return undefined;
    return computeSetCoverage(sets, targetCollection, modes);
  }, [editingModeId, creatingInCollection, sets, collections, modes]);

  return (
    <Dialog open={open} onClose={onClose} ariaLabel="Manage themes" closeOnOutsideClick glass={false} className="w-[480px] max-h-[520px] p-0 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-title font-medium text-[var(--foreground)]">Manage Themes</span>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      {/* Collections + modes list */}
      <div className="flex-1 overflow-y-auto px-4 py-2">
        {[...collections.values()].map((collection) => (
          <CollectionSection
            key={collection.id}
            collection={collection}
            modes={modes}
            collapsed={collapsedCollections.has(collection.id)}
            onToggle={() => toggleCollectionCollapse(collection.id)}
            onAddMode={() => { setCreatingInCollection(collection.name); setEditingModeId(null); }}
            onEditMode={(modeId) => { setEditingModeId(modeId); setCreatingInCollection(null); }}
            onDeleteMode={handleDeleteMode}
          />
        ))}

        {collections.size === 0 && (
          <div className="text-label text-[var(--foreground-muted)] py-4 text-center">
            No Themes yet
          </div>
        )}

        {/* New Mode button */}
        <button
          type="button"
          className="flex items-center gap-1 h-7 px-1 text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
          onClick={() => { setCreatingInCollection(''); setEditingModeId(null); }}
        >
          <Plus size={12} />
          New Theme
        </button>
      </div>

      {/* Edit form */}
      {isEditing && (
        <ModeEditForm
          key={editingModeId ?? creatingInCollection ?? ''}
          mode={editingMode}
          modeCollectionName={
            editingMode ? collections.get(editingMode.groupId)?.name : undefined
          }
          defaultCollectionName={creatingInCollection ?? undefined}
          existingCollectionNames={existingCollectionNames}
          coverage={editingCoverage}
          onSave={handleSaveMode}
          onCancel={() => { setEditingModeId(null); setCreatingInCollection(null); }}
        />
      )}
    </Dialog>
  );
}
