import { useState, useCallback, useRef, useMemo, useDeferredValue } from 'react';
import {
  X,
  Upload,
  Download,
  Minimize2,
  Maximize2,
  Braces,
  Replace,
  Search,
  EyeOff,
  Eye,
} from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { ImportReport } from '@repo/engine/variables';
import { useVariableManagerVisibility } from '../hooks/useVariableManagerVisibility';
import {
  useBaseFontSize,
  useVariableActions,
  useVariableSets,
} from '@/features/editor/core/variables';
import { useUsageIndex, useVariableListActions, useVariablesSurface } from '../../shared/hooks';
import { SetsSidebar } from './SetsSidebar';
import { ModeSelector } from '../../modes/components/ModeSelector';
import { VariableList } from '../../shared/components/VariableList';
import { EditVariableModal } from '../../shared/components/EditVariableModal';
import { JsonView } from './JsonView';
import { BulkRemapModal } from './BulkRemapModal';
import { ImportReportDialog } from './ImportReportDialog';
import { exportVariables, importVariables } from '../../shared/operations/importExport';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

type ManagerTab = 'list' | 'json';

export function VariableManager() {
  const { open, minimized, anchor, close } = useVariableManagerVisibility();
  const { setSurface } = useVariablesSurface();

  // Closing the manager (✕, Escape, click-away) returns the variables surface
  // to the side panel, so re-entering the Variables view shows the panel rather
  // than re-popping the manager.
  const handleClose = useCallback(() => {
    setSurface('panel');
    close();
  }, [setSurface, close]);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      anchor={anchor}
      ariaLabel="Variables manager"
      // Tailwind needs literal arbitrary-value classes, so the expanded size is
      // `w-[560px] h-[480px]` here. The matching MANAGER_MODAL_W / MANAGER_MODAL_H
      // constants in `../dimensions` drive the on-screen anchor clamp — keep the
      // two in lockstep (managerDimensions.test.ts pins those constants to
      // 560 / 480 so a clamp/size drift fails CI; if you change the size here,
      // change the constants too).
      className={cn('p-0', minimized ? 'w-[200px]' : 'w-[560px] h-[480px] flex flex-col')}
    >
      {minimized ? (
        <MinimizedHeader onClose={handleClose} />
      ) : (
        <ExpandedContent onClose={handleClose} />
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Minimized
// ---------------------------------------------------------------------------

function MinimizedHeader({ onClose }: { onClose: () => void }) {
  const { expand } = useVariableManagerVisibility();

  return (
    <div
      data-dialog-header
      className="flex items-center gap-2 px-3 py-2 cursor-grab active:cursor-grabbing"
    >
      <Braces size={14} className="text-[var(--foreground-muted)] shrink-0" />
      <span className="text-label font-medium text-[var(--foreground)] flex-1">Variables</span>
      <HeaderButton title="Expand" onClick={expand}>
        <Maximize2 size={12} />
      </HeaderButton>
      <HeaderButton title="Close" onClick={onClose}>
        <X size={12} />
      </HeaderButton>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Expanded
// ---------------------------------------------------------------------------

function ExpandedContent({ onClose }: { onClose: () => void }) {
  const { minimize } = useVariableManagerVisibility();
  const doc = useWorkspaceDoc();
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ManagerTab>('list');
  const [unusedFilter, setUnusedFilter] = useState(false);
  const [showEmptyGroups, setShowEmptyGroups] = useState(true);
  const [showBulkRemap, setShowBulkRemap] = useState(false);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sets = useVariableSets();
  const {
    editingPath,
    editingSetId,
    editingVariableId,
    creatingType,
    anchor,
    startCreate,
    startEdit,
    handleCloseEdit,
    handleDeleteVariable,
    handleRenameGroup,
    handleDuplicateGroup,
    handleDeleteGroup,
    confirm,
    confirmDialog,
  } = useVariableListActions(activeSetId);
  const { removeVariable } = useVariableActions();
  // Also guards against the edited variable vanishing mid-edit (its set deleted
  // here): otherwise the draft type/value desync and the value input crashes.
  const showEditModal =
    (creatingType !== null && activeSetId !== null) ||
    (editingPath !== null && editingVariableId !== null && editingSetId !== null);
  const modalSetId = editingVariableId !== null ? editingSetId : activeSetId;

  const usageIndex = useUsageIndex();
  const activeSet = activeSetId ? sets.get(activeSetId) : undefined;
  const unusedCount = useMemo(() => {
    if (!activeSet) return 0;
    let n = 0;
    for (const variable of activeSet.variables.values()) {
      const path = variable.path ?? variable.name;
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
      const count = [...set.variables.values()].filter((variable) =>
        (variable.path ?? variable.name).toLowerCase().includes(lowerQuery),
      ).length;
      const nameMatch = set.name.toLowerCase().includes(lowerQuery);
      if (count > 0 || nameMatch) matches.set(id, count);
    }
    return matches;
  }, [sets, lowerQuery]);

  const handleDeleteAllUnused = useCallback(async () => {
    if (!activeSetId || !activeSet || unusedCount === 0) return;
    const unused = [...activeSet.variables.values()]
      .map((variable) => variable.path ?? variable.name)
      .filter((path) => (usageIndex.get(path)?.total ?? 0) === 0);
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
        <span className="text-title font-medium text-[var(--foreground)] flex-1">Variables</span>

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
        <HeaderButton title="Export" onClick={() => void exportVariables(doc)}>
          <Download size={14} />
        </HeaderButton>
        <HeaderButton title="Minimize" onClick={minimize}>
          <Minimize2 size={14} />
        </HeaderButton>
        <HeaderButton title="Close" onClick={onClose}>
          <X size={14} />
        </HeaderButton>
      </div>

      {/* Body — glass shows through the gap; lists sit on opaque white cards
       *  so content reads cleanly regardless of canvas colour. iOS Settings
       *  pattern (sidebar list + detail pane as separate inset cards). */}
      <div className="flex flex-1 min-h-0 gap-2 p-2">
        <SetsSidebar
          activeSetId={activeSetId}
          onActiveSetChange={setActiveSetId}
          searchMatches={activeTab === 'list' ? searchMatches : undefined}
        />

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
                    aria-label="Search variables"
                    placeholder="Search variables…"
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="flex-1 bg-transparent text-label text-[var(--foreground)] outline-none placeholder:text-[var(--foreground-muted)]"
                  />
                </div>
                {unusedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setUnusedFilter((v) => !v)}
                    title={`${unusedCount} unused variable${unusedCount === 1 ? '' : 's'} — click to toggle filter`}
                    className={`h-7 px-2 text-caption rounded-md shrink-0 transition-colors ${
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
                    className="h-7 px-2 text-caption rounded-md shrink-0 text-red-500 hover:bg-red-500/10 transition-colors"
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
                onEditVariable={startEdit}
                onCreateVariable={startCreate}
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

      {showEditModal && modalSetId && (
        <EditVariableModal
          // Key on the target so re-pointing (edit A → edit B, edit → create)
          // remounts + re-seeds the draft — reset-with-key, no effect.
          key={JSON.stringify(
            editingVariableId !== null
              ? ['edit', editingSetId, editingVariableId, editingPath]
              : ['new', creatingType],
          )}
          setId={modalSetId}
          editSetId={editingSetId}
          editVariableId={editingVariableId}
          editPath={editingPath}
          defaultType={creatingType}
          onClose={handleCloseEdit}
          anchor={anchor ?? undefined}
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

function HeaderButton({
  title,
  onClick,
  active,
  children,
}: {
  title?: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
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
      className="h-7 w-11 px-1.5 rounded-md text-caption text-center bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
      title="Base font size (px) — used for rem-unit resolution"
    />
  );
}
