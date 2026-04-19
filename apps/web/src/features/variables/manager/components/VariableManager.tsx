import { useState, useCallback, useRef, useMemo } from 'react';
import { X, Upload, Download, Minimize2, Maximize2, Braces } from 'lucide-react';
import { cn } from '@repo/ui-kit/utils/cn';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { VariableType } from '@repo/engine/variables';
import { useVariableManagerVisibility } from '../hooks/useVariableManagerVisibility';
import { useVariableSets } from '../../shared/hooks';
import { SetsSidebar } from './SetsSidebar';
import { ThemeSelector } from '../../themes/components/ThemeSelector';
import { VariableList } from './VariableList';
import { EditVariableModal } from './EditVariableModal';
import { InspectView } from './InspectView';
import { JsonView } from './JsonView';
import { exportVariables, importVariables } from '../../shared/operations/importExport';

type ManagerTab = 'list' | 'inspect' | 'json';

export function VariableManager() {
  const { open, minimized, anchor, close, minimize, expand } = useVariableManagerVisibility();

  return (
    <Dialog
      open={open}
      onClose={close}
      anchor={anchor}
      className={cn('p-0', minimized ? 'w-[200px]' : 'w-[560px] h-[480px] flex flex-col')}
    >
      {minimized ? (
        <MinimizedHeader />
      ) : (
        <ExpandedContent />
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Minimized
// ---------------------------------------------------------------------------

function MinimizedHeader() {
  const { expand, close } = useVariableManagerVisibility();

  return (
    <div data-dialog-header className="flex items-center gap-2 px-3 py-2 cursor-grab active:cursor-grabbing">
      <Braces size={14} className="text-[var(--foreground-muted)] shrink-0" />
      <span className="text-[11px] font-medium text-[var(--foreground)] flex-1">Variables</span>
      <HeaderButton title="Expand" onClick={expand}><Maximize2 size={12} /></HeaderButton>
      <HeaderButton onClick={close}><X size={12} /></HeaderButton>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Expanded
// ---------------------------------------------------------------------------

function ExpandedContent() {
  const { close, minimize } = useVariableManagerVisibility();
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [creatingType, setCreatingType] = useState<VariableType | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ManagerTab>('list');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sets = useVariableSets();
  const showEditModal = editingPath !== null || creatingType !== null;

  // Single source of search filtering — used by both sidebar and variable list
  const lowerQuery = searchQuery.toLowerCase();
  // Single source of search filtering — Map<setId, matchCount> or undefined (no filter)
  const searchMatches = useMemo(() => {
    if (!lowerQuery) return undefined;
    const matches = new Map<string, number>();
    for (const [id, set] of sets) {
      const count = Object.keys(set.variables).filter((path) => path.toLowerCase().includes(lowerQuery)).length;
      const nameMatch = set.name.toLowerCase().includes(lowerQuery);
      if (count > 0 || nameMatch) matches.set(id, count);
    }
    return matches;
  }, [sets, lowerQuery]);

  const handleCloseEdit = useCallback(() => {
    setEditingPath(null);
    setCreatingType(null);
  }, []);

  return (
    <>
      {/* Header */}
      <div data-dialog-header className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)] cursor-grab active:cursor-grabbing shrink-0">
        <span className="text-sm font-medium text-[var(--foreground)]">Variables</span>
        <div className="flex items-center gap-1">
          <ThemeSelector />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.tokens,.tokens.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) { importVariables(file); e.target.value = ''; }
            }}
          />
          <HeaderButton title="Import" onClick={() => fileInputRef.current?.click()}>
            <Upload size={14} />
          </HeaderButton>
          <HeaderButton title="Export" onClick={exportVariables}>
            <Download size={14} />
          </HeaderButton>
          <HeaderButton title="Minimize" onClick={minimize}>
            <Minimize2 size={14} />
          </HeaderButton>
          <HeaderButton onClick={close}>
            <X size={14} />
          </HeaderButton>
        </div>
      </div>

      {/* Tab bar */}
      <div className="flex gap-0 border-b border-[var(--panel-separator)] shrink-0">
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
          <SetsSidebar activeSetId={activeSetId} onActiveSetChange={setActiveSetId} searchMatches={activeTab === 'list' ? searchMatches : undefined} />
        )}

        <div className="flex-1 flex flex-col min-h-0">
          {activeTab === 'list' && (
            <ListTab
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              activeSetId={activeSetId}
              onEditVariable={setEditingPath}
              onCreateVariable={setCreatingType}
            />
          )}
          {activeTab === 'inspect' && (
            <InspectView
              onNavigateToVariable={(setId) => {
                setActiveSetId(setId);
                setActiveTab('list');
              }}
            />
          )}
          {activeTab === 'json' && <JsonView setId={activeSetId} />}
        </div>
      </div>

      {showEditModal && activeSetId && (
        <EditVariableModal
          setId={activeSetId}
          editPath={editingPath}
          defaultType={creatingType}
          onClose={handleCloseEdit}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// List tab
// ---------------------------------------------------------------------------

function ListTab({
  searchQuery,
  onSearchChange,
  activeSetId,
  onEditVariable,
  onCreateVariable,
}: {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  activeSetId: string | null;
  onEditVariable: (path: string) => void;
  onCreateVariable: (type: VariableType) => void;
}) {
  return (
    <>
      <input
        type="text"
        placeholder="Search variables..."
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        className="w-full px-3 py-1.5 text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-b border-[var(--panel-separator)] outline-none placeholder:text-[var(--foreground-muted)]"
      />
      {activeSetId ? (
        <VariableList setId={activeSetId} onEditVariable={onEditVariable} onCreateVariable={onCreateVariable} searchQuery={searchQuery} />
      ) : (
        <div className="flex items-center justify-center flex-1 text-[11px] text-[var(--foreground-muted)]">
          No variable sets
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

function HeaderButton({ title, onClick, children }: { title?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
      onClick={onClick}
    >
      {children}
    </button>
  );
}
