import { useState, useCallback } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { VariableType } from '@repo/engine/variables';
import { SetsSidebar } from './SetsSidebar';
import { ThemeSelector } from '../../themes/components/ThemeSelector';
import { VariableList } from './VariableList';
import { EditVariableModal } from './EditVariableModal';
import { SearchResults } from './SearchResults';

interface VariableManagerProps {
  open: boolean;
  onClose: () => void;
}

export function VariableManager({ open, onClose }: VariableManagerProps) {
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [creatingType, setCreatingType] = useState<VariableType | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const showEditModal = editingPath !== null || creatingType !== null;

  const handleCloseEdit = useCallback(() => {
    setEditingPath(null);
    setCreatingType(null);
  }, []);

  const handleSelectResult = useCallback((setId: string, _path: string) => {
    setActiveSetId(setId);
    setSearchQuery('');
  }, []);

  return (
    <Dialog open={open} onClose={onClose} className="w-[720px] h-[520px] p-0 flex flex-col">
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
        <SetsSidebar activeSetId={activeSetId} onActiveSetChange={setActiveSetId} />

        <div className="flex-1 flex flex-col min-h-0">
          <input
            type="text"
            placeholder="Search variables..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full px-3 py-1.5 text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-b border-[var(--panel-separator)] outline-none placeholder:text-[var(--foreground-muted)]"
          />

          {searchQuery ? (
            <SearchResults query={searchQuery} onSelectResult={handleSelectResult} />
          ) : activeSetId ? (
            <VariableList
              setId={activeSetId}
              onEditVariable={setEditingPath}
              onCreateVariable={setCreatingType}
            />
          ) : (
            <div className="flex items-center justify-center flex-1 text-[11px] text-[var(--foreground-muted)]">
              No variable sets
            </div>
          )}
        </div>
      </div>

      {/* Edit / Create modal */}
      {showEditModal && activeSetId && (
        <EditVariableModal
          setId={activeSetId}
          editPath={editingPath}
          defaultType={creatingType}
          onClose={handleCloseEdit}
        />
      )}
    </Dialog>
  );
}
