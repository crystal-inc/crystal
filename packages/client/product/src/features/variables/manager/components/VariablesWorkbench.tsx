import {
  useCallback,
  useDeferredValue,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { ImportReport } from '@repo/engine/variables';
import {
  useVariableActions,
  useVariableSets,
} from '@/features/editor/core/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { EditVariableModal } from '../../shared/components/EditVariableModal';
import { VariableList } from '../../shared/components/VariableList';
import { useUsageIndex, useVariableListActions } from '../../shared/hooks';
import { BulkRemapModal } from './BulkRemapModal';
import { ImportReportDialog } from './ImportReportDialog';
import { JsonView } from './JsonView';
import { SetsSidebar } from './SetsSidebar';
import { VariablesListToolbar } from './VariablesListToolbar';
import {
  VariablesWorkbenchHeader,
  type VariablesWorkbenchTab,
} from './VariablesWorkbenchHeader';

type VariablesWorkbenchVariant = 'dialog' | 'space';

const VARIABLES_SURFACE_BACKGROUND = {
  dialog: 'var(--white)',
  space: 'var(--app-surface-bg)',
} as const satisfies Record<VariablesWorkbenchVariant, string>;

interface VariablesWorkbenchProps {
  variant: VariablesWorkbenchVariant;
  toolbarEnd?: ReactNode;
}

/**
 * The full variables editing surface shared by the floating manager and the
 * docked workspace. Hosts own only their shell-specific chrome.
 */
export function VariablesWorkbench({
  variant,
  toolbarEnd,
}: VariablesWorkbenchProps) {
  const doc = useWorkspaceDoc();
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<VariablesWorkbenchTab>('list');
  const [unusedFilter, setUnusedFilter] = useState(false);
  const [showEmptyGroups, setShowEmptyGroups] = useState(true);
  const [showBulkRemap, setShowBulkRemap] = useState(false);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);

  const sets = useVariableSets();
  const actions = useVariableListActions(activeSetId);
  const { confirm } = actions;
  const { removeVariable } = useVariableActions();
  const usageIndex = useUsageIndex();
  const activeSet = activeSetId ? sets.get(activeSetId) : undefined;

  const unusedCount = useMemo(() => {
    if (!activeSet) return 0;

    let count = 0;
    for (const variable of activeSet.variables.values()) {
      const path = variable.path ?? variable.name;
      if ((usageIndex.get(path)?.total ?? 0) === 0) count++;
    }
    return count;
  }, [activeSet, usageIndex]);

  const deferredQuery = useDeferredValue(searchQuery);
  const normalizedQuery = deferredQuery.toLowerCase();
  const searchMatches = useMemo(() => {
    if (!normalizedQuery) return undefined;

    const matches = new Map<string, number>();
    for (const [id, set] of sets) {
      const matchCount = [...set.variables.values()].filter((variable) =>
        (variable.path ?? variable.name)
          .toLowerCase()
          .includes(normalizedQuery),
      ).length;
      if (matchCount > 0 || set.name.toLowerCase().includes(normalizedQuery)) {
        matches.set(id, matchCount);
      }
    }
    return matches;
  }, [sets, normalizedQuery]);

  const handleDeleteAllUnused = useCallback(async () => {
    if (!activeSetId || !activeSet || unusedCount === 0) return;

    const unusedPaths = [...activeSet.variables.values()]
      .map((variable) => variable.path ?? variable.name)
      .filter((path) => (usageIndex.get(path)?.total ?? 0) === 0);
    if (unusedPaths.length === 0) return;

    const confirmed = await confirm({
      title: 'Delete unused variables',
      message: `Delete ${unusedPaths.length} unused variable${unusedPaths.length === 1 ? '' : 's'} from "${activeSet.name}"?`,
      confirmLabel: `Delete ${unusedPaths.length}`,
      destructive: true,
    });
    if (!confirmed) return;

    for (const path of unusedPaths) removeVariable(activeSetId, path);
  }, [
    activeSet,
    activeSetId,
    confirm,
    removeVariable,
    unusedCount,
    usageIndex,
  ]);

  const showEditModal =
    actions.creatingType !== null ||
    (actions.editingPath !== null &&
      actions.editingVariableId !== null &&
      actions.editingSetId !== null);
  const modalSetId =
    actions.editingVariableId !== null ? actions.editingSetId : activeSetId;
  const surfaceBackground = VARIABLES_SURFACE_BACKGROUND[variant];

  const content = (
    <>
      <VariablesWorkbenchHeader
        doc={doc}
        activeSetId={activeSetId}
        activeTab={activeTab}
        draggable={variant === 'dialog'}
        surfaceBackground={surfaceBackground}
        trailingActions={toolbarEnd}
        onActiveTabChange={setActiveTab}
        onBulkRemap={() => setShowBulkRemap(true)}
        onImportReport={setImportReport}
      />

      <div className='flex min-h-0 flex-1 gap-2 p-2'>
        <SetsSidebar
          activeSetId={activeSetId}
          onActiveSetChange={setActiveSetId}
          searchMatches={activeTab === 'list' ? searchMatches : undefined}
        />

        <div
          className='flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[var(--panel-separator)]'
          style={{ background: surfaceBackground }}
        >
          {activeTab === 'list' ? (
            <>
              <VariablesListToolbar
                unusedCount={unusedCount}
                unusedFilter={unusedFilter}
                showEmptyGroups={showEmptyGroups}
                onSearchQueryChange={setSearchQuery}
                onUnusedFilterChange={setUnusedFilter}
                onDeleteAllUnused={() => void handleDeleteAllUnused()}
                onShowEmptyGroupsChange={setShowEmptyGroups}
              />
              <VariableList
                setId={activeSetId}
                onEditVariable={actions.startEdit}
                onCreateVariable={actions.startCreate}
                onDeleteVariable={actions.handleDeleteVariable}
                // §10.4: both surfaces operate on the SAME Token commands, so
                // duplicate and move-between-Sets are offered here too.
                onDuplicateVariable={actions.handleDuplicateVariable}
                onMoveVariable={actions.handleMoveVariable}
                onRenameGroup={actions.handleRenameGroup}
                onDuplicateGroup={actions.handleDuplicateGroup}
                onDeleteGroup={actions.handleDeleteGroup}
                searchQuery={deferredQuery}
                onlyUnused={unusedFilter}
                showEmptyGroups={showEmptyGroups}
              />
            </>
          ) : (
            <JsonView setId={activeSetId} />
          )}
        </div>
      </div>

      {showEditModal ? (
        <EditVariableModal
          key={JSON.stringify(
            actions.editingVariableId !== null
              ? [
                  'edit',
                  actions.editingSetId,
                  actions.editingVariableId,
                  actions.editingPath,
                ]
              : ['new', actions.creatingType],
          )}
          setId={modalSetId}
          editSetId={actions.editingSetId}
          editVariableId={actions.editingVariableId}
          editPath={actions.editingPath}
          defaultType={actions.creatingType}
          onClose={actions.handleCloseEdit}
          onCreatedInSet={setActiveSetId}
          anchor={actions.anchor ?? undefined}
        />
      ) : null}

      {activeSetId ? (
        <BulkRemapModal
          open={showBulkRemap}
          setId={activeSetId}
          onClose={() => setShowBulkRemap(false)}
        />
      ) : null}

      <ImportReportDialog
        open={importReport !== null}
        report={importReport}
        onClose={() => setImportReport(null)}
      />

      {actions.confirmDialog}
    </>
  );

  if (variant === 'dialog') return content;

  return (
    <div
      className='flex min-h-0 flex-1 flex-col'
      style={{ background: surfaceBackground }}
    >
      {content}
    </div>
  );
}
