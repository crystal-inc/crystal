import { useState, useCallback, useRef, useMemo, useDeferredValue } from 'react';
import { X, Upload, Download, Minimize2, Maximize2, Braces } from 'lucide-react';
import { cn } from '@repo/ui-kit/utils/cn';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { VariableType } from '@repo/engine/variables';
import { useVariableManagerVisibility } from '../hooks/useVariableManagerVisibility';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { useVariableSets, useVariableActions, useBaseFontSize } from '../../shared/hooks';
import { useUsageIndex } from '../../shared/hooks/useUsageCount';
import { SetsSidebar } from './SetsSidebar';
import { ModeSelector } from '../../modes/components/ModeSelector';
import { VariableList } from './VariableList';
import { EditVariableModal } from './EditVariableModal';
import { JsonView } from './JsonView';
import { ModeDirtyIndicator } from './ModeDirtyIndicator';
import { RenameDialog } from './RenameDialog';
import { GroupRenameDialog } from './GroupRenameDialog';
import { BulkRemapModal } from './BulkRemapModal';
import { exportVariables, importVariables } from '../../shared/operations/importExport';

type ManagerTab = 'list' | 'json';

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
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [groupRename, setGroupRename] = useState<{ prefix: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ManagerTab>('list');
  const [unusedFilter, setUnusedFilter] = useState(false);
  const [showBulkRemap, setShowBulkRemap] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sets = useVariableSets();
  const {
    removeVariable,
    duplicateVariableGroup,
    deleteVariableGroup,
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
      {/* Header */}
      <div data-dialog-header className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)] cursor-grab active:cursor-grabbing shrink-0">
        <span className="text-sm font-medium text-[var(--foreground)]">Variables</span>
        <div className="flex items-center gap-1">
          {activeSetId && (
            <button
              type="button"
              onClick={() => setShowBulkRemap(true)}
              className="px-2 py-1 text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
              title="Bulk remap — replace paths across the active set"
            >
              Bulk Remap
            </button>
          )}
          <ModeSelector />
          <ModeDirtyIndicator />
          <BaseFontSizeInput />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.tokens,.tokens.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void importVariables(file).then((result) => {
                  if (!result.ok) alert(result.error);
                });
                e.target.value = '';
              }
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
        {(['list', 'json'] as const).map((tab) => (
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
        <SetsSidebar activeSetId={activeSetId} onActiveSetChange={setActiveSetId} searchMatches={activeTab === 'list' ? searchMatches : undefined} />

        <div className="flex-1 flex flex-col min-h-0">
          {activeTab === 'list' && (
            <>
              <div className="flex items-stretch border-b border-[var(--panel-separator)]">
                <input
                  type="text"
                  placeholder="Search variables..."
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="flex-1 px-3 py-1.5 text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] outline-none placeholder:text-[var(--foreground-muted)]"
                />
                {unusedCount > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setUnusedFilter((v) => !v)}
                      title="Toggle unused-only filter"
                      className={`px-2 text-[10px] shrink-0 transition-colors ${
                        unusedFilter
                          ? 'bg-yellow-400/20 text-yellow-500'
                          : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      ⚠ {unusedCount} unused
                    </button>
                    {unusedFilter && (
                      <button
                        type="button"
                        onClick={handleDeleteAllUnused}
                        title={`Delete all ${unusedCount} unused variables`}
                        className="px-2 text-[10px] shrink-0 text-red-400 hover:bg-red-500/10 transition-colors"
                      >
                        Delete all
                      </button>
                    )}
                  </>
                )}
              </div>
              <VariableList
                setId={activeSetId}
                onEditVariable={setEditingPath}
                onCreateVariable={setCreatingType}
                onRenameVariable={setRenamingPath}
                onDeleteVariable={handleDeleteVariable}
                onRenameGroup={(prefix) => setGroupRename({ prefix })}
                onDuplicateGroup={handleDuplicateGroup}
                onDeleteGroup={handleDeleteGroup}
                searchQuery={deferredQuery}
                onlyUnused={unusedFilter}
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

      {renamingPath !== null && activeSetId && (
        <RenameDialog
          open
          setId={activeSetId}
          oldPath={renamingPath}
          onClose={() => setRenamingPath(null)}
        />
      )}

      {groupRename && activeSetId && (
        <GroupRenameDialog
          open
          setId={activeSetId}
          oldPrefix={groupRename.prefix}
          onClose={() => setGroupRename(null)}
        />
      )}

      {activeSetId && (
        <BulkRemapModal
          open={showBulkRemap}
          setId={activeSetId}
          onClose={() => setShowBulkRemap(false)}
        />
      )}

      {confirmDialog}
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

/**
 * Base font size input — drives rem-unit resolution across the workspace.
 * Writes through to `VariableStore.setBaseFontSize`, which bumps the store
 * version and triggers a full re-propagation via workspace.ts.
 */
function BaseFontSizeInput() {
  const [value, setValue] = useBaseFontSize();
  return (
    <label
      className="flex items-center gap-1 px-1.5 text-[10px] text-[var(--foreground-muted)]"
      title="Base font size — used for rem-unit resolution"
    >
      <span>Base:</span>
      <input
        type="number"
        min={1}
        max={100}
        value={value}
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          if (Number.isFinite(n) && n > 0) setValue(n);
        }}
        className="h-6 w-10 px-1 rounded-md text-[10px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
      />
      <span>px</span>
    </label>
  );
}
