import {
  useCallback,
  useDeferredValue,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  useTokenActions,
  useTokenSets,
} from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { EditTokenModal } from '../../shared/components/EditTokenModal';
import { TokenList } from '../../shared/components/TokenList';
import { useUsageIndex, useTokenListActions } from '../../shared/hooks';
import { BulkRemapModal } from './BulkRemapModal';
import { JsonView } from './JsonView';
import { SetsSidebar } from './SetsSidebar';
import { TokensListToolbar } from './TokensListToolbar';
import {
  TokensWorkbenchHeader,
  type TokensWorkbenchTab,
} from './TokensWorkbenchHeader';

/** The one opaque surface the workbench paints on. */
const WORKBENCH_BACKGROUND = 'var(--app-surface-bg)';

interface TokensWorkbenchProps {
  /**
   * Host chrome appended to the toolbar — the floating host's minimize/close
   * buttons. A SLOT, not a variant: the workbench neither knows nor branches on
   * what goes in it.
   */
  toolbarEnd?: ReactNode;
}

/**
 * The advanced Token manager: the product's ONE advanced Tokens surface.
 *
 * It is hosted exactly one way — inside `TokensManager`'s floating draggable
 * Dialog — so it carries no `variant` seam. It once had one, back when a docked
 * host existed too, and a callerless second configuration reads as supported: a
 * partially independent implementation of a surface that is meant to be
 * singular. `toolbarEnd` is the opposite kind of prop. It hands the host a place
 * to put its own chrome without teaching this component that hosts differ, so
 * the surface stays one shape however it is framed.
 */
export function TokensWorkbench({ toolbarEnd }: TokensWorkbenchProps) {
  const doc = useWorkspaceDoc();
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<TokensWorkbenchTab>('list');
  const [unusedFilter, setUnusedFilter] = useState(false);
  const [showEmptyGroups, setShowEmptyGroups] = useState(true);
  const [showBulkRemap, setShowBulkRemap] = useState(false);

  const sets = useTokenSets();
  const actions = useTokenListActions(activeSetId);
  const { confirm } = actions;
  const { removeToken } = useTokenActions();
  const usageIndex = useUsageIndex();
  const activeSet = activeSetId ? sets.get(activeSetId) : undefined;

  const unusedCount = useMemo(() => {
    if (!activeSet) return 0;

    let count = 0;
    for (const token of activeSet.tokens.values()) {
      const path = token.path ?? token.name;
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
      const matchCount = [...set.tokens.values()].filter((token) =>
        (token.path ?? token.name)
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

    const unusedPaths = [...activeSet.tokens.values()]
      .map((token) => token.path ?? token.name)
      .filter((path) => (usageIndex.get(path)?.total ?? 0) === 0);
    if (unusedPaths.length === 0) return;

    const confirmed = await confirm({
      title: 'Delete unused Tokens',
      message: `Delete ${unusedPaths.length} unused Token${unusedPaths.length === 1 ? '' : 's'} from "${activeSet.name}"?`,
      confirmLabel: `Delete ${unusedPaths.length}`,
      destructive: true,
    });
    if (!confirmed) return;

    for (const path of unusedPaths) removeToken(activeSetId, path);
  }, [
    activeSet,
    activeSetId,
    confirm,
    removeToken,
    unusedCount,
    usageIndex,
  ]);

  const showEditModal =
    actions.creatingType !== null ||
    (actions.editingPath !== null &&
      actions.editingTokenId !== null &&
      actions.editingSetId !== null);
  const modalSetId =
    actions.editingTokenId !== null ? actions.editingSetId : activeSetId;
  return (
    <div
      className='flex min-h-0 flex-1 flex-col'
      style={{ background: WORKBENCH_BACKGROUND }}
    >
      <TokensWorkbenchHeader
        doc={doc}
        activeSetId={activeSetId}
        activeTab={activeTab}
        surfaceBackground={WORKBENCH_BACKGROUND}
        trailingActions={toolbarEnd}
        onActiveTabChange={setActiveTab}
        onBulkRemap={() => setShowBulkRemap(true)}
      />

      <div className='flex min-h-0 flex-1 gap-2 p-2'>
        <SetsSidebar
          activeSetId={activeSetId}
          onActiveSetChange={setActiveSetId}
          searchMatches={activeTab === 'list' ? searchMatches : undefined}
        />

        <div
          className='flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[var(--panel-separator)]'
          style={{ background: WORKBENCH_BACKGROUND }}
        >
          {activeTab === 'list' ? (
            <>
              <TokensListToolbar
                unusedCount={unusedCount}
                unusedFilter={unusedFilter}
                showEmptyGroups={showEmptyGroups}
                onSearchQueryChange={setSearchQuery}
                onUnusedFilterChange={setUnusedFilter}
                onDeleteAllUnused={() => void handleDeleteAllUnused()}
                onShowEmptyGroupsChange={setShowEmptyGroups}
              />
              <TokenList
                setId={activeSetId}
                onEditToken={actions.startEdit}
                onCreateToken={actions.startCreate}
                onDeleteToken={actions.handleDeleteToken}
                // §10.4: both surfaces operate on the SAME Token commands, so
                // duplicate and move-between-Sets are offered here too.
                onDuplicateToken={actions.handleDuplicateToken}
                onMoveToken={actions.handleMoveToken}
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
        <EditTokenModal
          key={JSON.stringify(
            actions.editingTokenId !== null
              ? [
                  'edit',
                  actions.editingSetId,
                  actions.editingTokenId,
                  actions.editingPath,
                ]
              : ['new', actions.creatingType],
          )}
          setId={modalSetId}
          editSetId={actions.editingSetId}
          editTokenId={actions.editingTokenId}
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

      {actions.confirmDialog}
    </div>
  );
}
