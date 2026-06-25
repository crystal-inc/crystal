import { useState, useCallback, useRef, useMemo, useDeferredValue } from 'react';
import { X, Upload, Download, Minimize2, Maximize2, Braces, Replace, Search, EyeOff, Eye } from 'lucide-react';
import { cn } from '@repo/ui-kit/utils/cn';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { VariableType, ImportReport } from '@repo/engine/variables';
import { useVariableManagerVisibility } from '../hooks/useVariableManagerVisibility';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { useVariableSets, useVariableActions, useBaseFontSize } from '@/features/editor/core/variables';
import { useUsageIndex } from '../../shared/hooks';
import { SetsSidebar } from './SetsSidebar';
import { ModeSelector } from '../../modes/components/ModeSelector';
import { VariableList } from './VariableList';
import { EditVariableModal } from './EditVariableModal';
import { JsonView } from './JsonView';
import { BulkRemapModal } from './BulkRemapModal';
import { ImportReportDialog } from './ImportReportDialog';
import { exportVariables, importVariables } from '../../shared/operations/importExport';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

type ManagerTab = 'list' | 'json';

export function VariableManager() {
  const { open, minimized, anchor, close } = useVariableManagerVisibility();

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
  const doc = useWorkspaceDoc();
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [creatingType, setCreatingType] = useState<VariableType | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ManagerTab>('list');
  const [unusedFilter, setUnusedFilter] = useState(false);
  const [showEmptyGroups, setShowEmptyGroups] = useState(true);
  const [showBulkRemap, setShowBulkRemap] = useState(false);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sets = useVariableSets();
  const {
    removeVariable,
    duplicateVariableGroup,
    deleteVariableGroup,
    renameVariableGroup,
  } = useVariableActions();
  const showEditModal = editingPath !== null || creatingType !== null;

  const usageIndex = useUsageIndex();
  const activeSet = activeSetId ? sets.get(activeSetId) : undefined;
  const unusedCount = useMemo(() => {
    if (!activeSet) return 0;
    let n = 0;
    for (const path of Object.keys(activeSet.variables)) {
      if ((usageIndex.get(path)?.total ?? 0) === 0) n++;
    }
    return n;
  }, [activeSet, usageIndex]);

  // Deferred so typing stays responsive while filtering runs on lower priority
  const deferredQuery = useDeferredValue(searchQuery);
  const lowerQuery = deferredQuery.toLowerCase();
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

  const { confirm, element: confirmDialog } = useConfirmDialog();

  const handleDeleteVariable = useCallback(
    async (path: string) => {
      if (!activeSetId) return;
      const ok = await confirm({
        title: 'Delete variable',
        message: `Delete variable "${path}"? Any bindings pointing to it will become broken references.`,
        confirmLabel: 'Delete',
        destructive: true,
      });
      if (!ok) return;
      removeVariable(activeSetId, path);
    },
    [activeSetId, removeVariable, confirm],
  );

  const handleRenameGroup = useCallback(
    (oldPath: string, newPath: string) => {
      if (!activeSetId) return;
      renameVariableGroup(activeSetId, oldPath, newPath);
    },
    [activeSetId, renameVariableGroup],
  );

  const handleDuplicateGroup = useCallback(
    (prefix: string) => {
      if (!activeSetId) return;
      duplicateVariableGroup(activeSetId, prefix);
    },
    [activeSetId, duplicateVariableGroup],
  );

  const handleDeleteGroup = useCallback(
    async (prefix: string) => {
      if (!activeSetId) return;
      const ok = await confirm({
        title: 'Delete group',
        message: `Delete group "${prefix}" and every variable under it?`,
        confirmLabel: 'Delete group',
        destructive: true,
      });
      if (!ok) return;
      deleteVariableGroup(activeSetId, prefix);
    },
    [activeSetId, deleteVariableGroup, confirm],
  );

  const handleDeleteAllUnused = useCallback(async () => {
    if (!activeSetId || !activeSet || unusedCount === 0) return;
    const unused = Object.keys(activeSet.variables).filter(
      (p) => (usageIndex.get(p)?.total ?? 0) === 0,
    );
    if (unused.length === 0) return;
    const ok = await confirm({
      title: 'Delete unused variables',
      message: `Delete ${unused.length} unused variable${unused.length === 1 ? '' : 's'} from "${activeSet.name}"?`,
      confirmLabel: `Delete ${unused.length}`,
      destructive: true,
    });
    if (!ok) return;
    for (const path of unused) {
      removeVariable(activeSetId, path);
    }
  }, [activeSetId, activeSet, unusedCount, usageIndex, removeVariable, confirm]);

  return (
    <>
      {/* Header — title + domain tools (mode, base) + view toggle + chrome.
       *  Opaque white "navbar" sitting over the glass body — iOS pattern of a
       *  solid title bar above a frosted sheet. Rounded top corners match the
       *  dialog shell. */}
      <div
        data-dialog-header
        className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--panel-separator)] cursor-grab active:cursor-grabbing shrink-0 rounded-t-xl"
        style={{ background: 'var(--white)' }}
      >
        <span className="text-sm font-medium text-[var(--foreground)] flex-1">Variables</span>

        {/* Domain tools */}
        <ModeSelector />
        <BaseFontSizeInput />
        {activeSetId && (
          <HeaderButton
            title="Bulk remap — replace paths across the active set"
            onClick={() => setShowBulkRemap(true)}
          >
            <Replace size={14} />
          </HeaderButton>
        )}
        <HeaderButton
          title={activeTab === 'list' ? 'Show JSON' : 'Show list'}
          active={activeTab === 'json'}
          onClick={() => setActiveTab(activeTab === 'list' ? 'json' : 'list')}
        >
          <Braces size={14} />
        </HeaderButton>

        <span className="w-px h-4 bg-[var(--panel-separator)] mx-1" aria-hidden />

        {/* Chrome */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.tokens,.tokens.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              importVariables(doc, file).then((result) => {
                if (!result.ok) {
                  alert(result.error);
                  return;
                }
                if (result.report.skipped.length > 0 || result.report.migrated.length > 0) {
                  setImportReport(result.report);
                }
              });
              e.target.value = '';
            }
          }}
        />
        <HeaderButton title="Import" onClick={() => fileInputRef.current?.click()}>
          <Upload size={14} />
        </HeaderButton>
        <HeaderButton title="Export" onClick={() => exportVariables(doc)}>
          <Download size={14} />
        </HeaderButton>
        <HeaderButton title="Minimize" onClick={minimize}>
          <Minimize2 size={14} />
        </HeaderButton>
        <HeaderButton onClick={close}>
          <X size={14} />
        </HeaderButton>
      </div>

      {/* Body — glass shows through the gap; lists sit on opaque white cards
       *  so content reads cleanly regardless of canvas colour. iOS Settings
       *  pattern (sidebar list + detail pane as separate inset cards). */}
      <div className="flex flex-1 min-h-0 gap-2 p-2">
        <SetsSidebar activeSetId={activeSetId} onActiveSetChange={setActiveSetId} searchMatches={activeTab === 'list' ? searchMatches : undefined} />

        <div
          className="flex-1 flex flex-col min-h-0 rounded-lg overflow-hidden border border-[var(--panel-separator)]"
          style={{ background: 'var(--white)' }}
        >
          {activeTab === 'list' && (
            <>
              <div className="flex items-center gap-1 px-3 py-2 border-b border-[var(--panel-separator)] shrink-0">
                <div className="flex items-center gap-1.5 flex-1 px-2 h-7 rounded-md bg-[var(--panel-input-bg)]">
                  <Search size={12} className="text-[var(--foreground-muted)] shrink-0" />
                  <input
                    type="text"
                    placeholder="Search variables…"
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="flex-1 bg-transparent text-[11px] text-[var(--foreground)] outline-none placeholder:text-[var(--foreground-muted)]"
                  />
                </div>
                {unusedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setUnusedFilter((v) => !v)}
                    title={`${unusedCount} unused variable${unusedCount === 1 ? '' : 's'} — click to toggle filter`}
                    className={`h-7 px-2 text-[10px] rounded-md shrink-0 transition-colors ${
                      unusedFilter
                        ? 'bg-yellow-400/15 text-yellow-600'
                        : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {unusedCount} unused
                  </button>
                )}
                {unusedFilter && (
                  <button
                    type="button"
                    onClick={handleDeleteAllUnused}
                    title={`Delete all ${unusedCount} unused variables`}
                    className="h-7 px-2 text-[10px] rounded-md shrink-0 text-red-500 hover:bg-red-500/10 transition-colors"
                  >
                    Delete all
                  </button>
                )}
                <HeaderButton
                  title={showEmptyGroups ? 'Hide empty groups' : 'Show empty groups'}
                  active={!showEmptyGroups}
                  onClick={() => setShowEmptyGroups((v) => !v)}
                >
                  {showEmptyGroups ? <Eye size={14} /> : <EyeOff size={14} />}
                </HeaderButton>
              </div>
              <VariableList
                setId={activeSetId}
                onEditVariable={setEditingPath}
                onCreateVariable={setCreatingType}
                onDeleteVariable={handleDeleteVariable}
                onRenameGroup={handleRenameGroup}
                onDuplicateGroup={handleDuplicateGroup}
                onDeleteGroup={handleDeleteGroup}
                searchQuery={deferredQuery}
                onlyUnused={unusedFilter}
                showEmptyGroups={showEmptyGroups}
              />
            </>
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

      {activeSetId && (
        <BulkRemapModal
          open={showBulkRemap}
          setId={activeSetId}
          onClose={() => setShowBulkRemap(false)}
        />
      )}

      <ImportReportDialog
        open={importReport !== null}
        report={importReport}
        onClose={() => setImportReport(null)}
      />

      {confirmDialog}
    </>
  );
}

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

function HeaderButton({ title, onClick, active = false, children }: { title?: string; onClick: () => void; active?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      className={cn(
        'p-1 rounded-md transition-colors',
        active
          ? 'bg-[var(--surface-hover)] text-[var(--foreground)]'
          : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]',
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * Base font size input — drives rem-unit resolution across the workspace.
 * Writes through to `VariableStore.setBaseFontSize`, which bumps the store
 * version and triggers a full re-propagation via workspace.ts.
 */
function BaseFontSizeInput() {
  const [value, setValue] = useBaseFontSize();
  return (
    <input
      type="number"
      min={1}
      max={100}
      value={value}
      onChange={(e) => {
        const n = parseFloat(e.target.value);
        if (Number.isFinite(n) && n > 0) setValue(n);
      }}
      className="h-7 w-11 px-1.5 rounded-md text-[10px] text-center bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
      title="Base font size (px) — used for rem-unit resolution"
    />
  );
}
