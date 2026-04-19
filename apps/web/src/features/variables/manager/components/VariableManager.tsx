import { useState, useCallback, useRef } from 'react';
import { X, Upload, Download } from 'lucide-react';
import { cn } from '@repo/ui-kit/utils/cn';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { VariableType } from '@repo/engine/variables';
import { SetsSidebar } from './SetsSidebar';
import { ThemeSelector } from '../../themes/components/ThemeSelector';
import { VariableList } from './VariableList';
import { EditVariableModal } from './EditVariableModal';
import { SearchResults } from './SearchResults';
import { InspectView } from './InspectView';
import { JsonView } from './JsonView';
import { exportVariables, importVariables } from '../../shared/operations/importExport';

type ManagerTab = 'list' | 'inspect' | 'json';

interface VariableManagerProps {
  open: boolean;
  onClose: () => void;
  anchor?: { x: number; y: number };
}

export function VariableManager({ open, onClose, anchor }: VariableManagerProps) {
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [creatingType, setCreatingType] = useState<VariableType | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ManagerTab>('list');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const showEditModal = editingPath !== null || creatingType !== null;

  const handleCloseEdit = useCallback(() => {
    setEditingPath(null);
    setCreatingType(null);
  }, []);

  const handleSelectResult = useCallback((setId: string, _path: string) => {
    setActiveSetId(setId);
    setSearchQuery('');
  }, []);

  const handleImport = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      importVariables(file);
      e.target.value = '';
    }
  }, []);

  return (
    <Dialog open={open} onClose={onClose} anchor={anchor} className="w-[560px] h-[480px] p-0 flex flex-col">
      {/* Header — drag handle for anchored dialog */}
      <div data-dialog-header className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)] cursor-grab active:cursor-grabbing">
        <span className="text-sm font-medium text-[var(--foreground)]">Variables</span>
        <div className="flex items-center gap-2">
          <ThemeSelector />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.tokens,.tokens.json"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
            title="Import variables"
            onClick={handleImport}
          >
            <Upload size={14} />
          </button>
          <button
            type="button"
            className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
            title="Export variables"
            onClick={exportVariables}
          >
            <Download size={14} />
          </button>
          <button
            type="button"
            className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Tab bar */}
      <div className="flex gap-0 border-b border-[var(--panel-separator)]">
        {(['list', 'inspect', 'json'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            className={cn(
              'px-3 py-1.5 text-[11px] capitalize',
              activeTab === tab
                ? 'text-[var(--foreground)] border-b-2 border-[var(--color-accent)]'
                : 'text-[var(--foreground-muted)]',
            )}
            onClick={() => setActiveTab(tab)}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex flex-1 min-h-0">
        {(activeTab === 'list' || activeTab === 'json') && (
          <SetsSidebar activeSetId={activeSetId} onActiveSetChange={setActiveSetId} />
        )}

        <div className="flex-1 flex flex-col min-h-0">
          {activeTab === 'list' && (
            <>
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
            </>
          )}

          {activeTab === 'inspect' && (
            <InspectView
              onNavigateToVariable={(setId, _path) => {
                setActiveSetId(setId);
                setActiveTab('list');
              }}
            />
          )}

          {activeTab === 'json' && (
            <JsonView setId={activeSetId} />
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
