import { useState } from 'react';
import { Settings2 } from '@repo/ui-kit/icons';
import {
  useTokenSets,
  useTokensPanelView,
} from '@/features/editor/core/tokens';
import { TokensEmptyState } from './empty/TokensEmptyState';
import { TokenEditorPopover } from './editor/TokenEditorPopover';
import { useTokenEditor } from './editor/useTokenEditor';
import { AddTokenButton } from './header/AddTokenButton';
import { ThemeGroupControls } from './header/ThemeGroupControls';
import { TokenSearchRow } from './header/TokenSearchRow';
import { TokensViewSwitch } from './header/TokensViewSwitch';
import { TokensFileActions } from './header/TokensFileActions';
import { TokenListPane } from './list/TokenListPane';
import { useTokenPanelActions } from './list/useTokenPanelActions';
import { TableHeaderRow } from './table/TableHeaderRow';
import { TokensTableView } from './table/TokensTableView';
import { TokensManagementView } from './management/TokensManagementView';

/** The main panel uses effective tokens; storage and configuration have their own view. */
export function TokensView() {
  const editor = useTokenEditor();
  const listActions = useTokenPanelActions();
  const panelView = useTokensPanelView();
  const [query, setQuery] = useState('');
  const tokenSets = useTokenSets();
  const hasTokens = [...tokenSets.values()].some((set) => set.tokens.size > 0);
  const hasThemeControls = hasTokens || tokenSets.size > 0;
  const table = panelView.view === 'table';
  const management = panelView.managementOpen;
  const createToken = (anchor: DOMRect) =>
    void editor.openCreate({ type: null, prefix: null, anchor });
  // Settle a live edit before moving away from the view that opened it.
  const navigate = async (next: () => void) => {
    if (!(await editor.close())) return;
    next();
  };

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      {management ? (
        <TokensManagementView
          key={
            panelView.managementThemeId ??
            panelView.managementCreateGroupId ??
            'overview'
          }
          editor={editor}
          initialThemeId={panelView.managementThemeId}
          initialCreateGroupId={panelView.managementCreateGroupId}
          onClose={() => void navigate(panelView.closeManagement)}
        />
      ) : (
        <>
          <div className='flex shrink-0 flex-col gap-3 p-3'>
            <div className='flex items-center justify-between gap-3'>
              {hasTokens ? (
                <TokensViewSwitch
                  view={panelView.view}
                  onViewChange={(view) =>
                    void navigate(() => panelView.setView(view))
                  }
                />
              ) : (
                <span />
              )}
              <div
                role='group'
                aria-label='Token tools'
                className='flex shrink-0 items-center gap-3'
              >
                <button
                  type='button'
                  onClick={() =>
                    void navigate(() => panelView.openManagement())
                  }
                  className='flex h-[30px] shrink-0 items-center gap-1 rounded-md px-2 text-label font-medium text-app-label-muted transition-colors hover:bg-app-tile hover:text-foreground'
                >
                  <Settings2 aria-hidden='true' size={14} strokeWidth={1.5} />
                  Manage
                </button>
                <TokensFileActions />
              </div>
            </div>
            {hasThemeControls ? (
              <div className='flex flex-wrap items-start justify-between gap-3'>
                <div className='min-w-0 flex-1 basis-auto'>
                  <ThemeGroupControls
                    compact
                    beforeThemeChange={editor.close}
                    onCreateTheme={(groupId) =>
                      void navigate(() => panelView.openThemeCreation(groupId))
                    }
                  />
                </div>
                {hasTokens ? (
                  <div className='ml-auto shrink-0'>
                    <AddTokenButton onCreate={createToken} />
                  </div>
                ) : null}
              </div>
            ) : null}
            {hasTokens && table ? (
              <TableHeaderRow beforeGroupChange={editor.close} />
            ) : null}
          </div>
          <div className='flex min-h-0 flex-1 flex-col gap-3'>
            {hasTokens ? (
              <div className='shrink-0 px-3'>
                <TokenSearchRow query={query} onQueryChange={setQuery} />
              </div>
            ) : null}
            {hasTokens && table ? (
              <TokensTableView query={query} editor={editor} />
            ) : (
              <section
                aria-label='Tokens'
                className='flex min-h-0 flex-1 flex-col overflow-y-auto pb-3'
              >
                {hasTokens ? (
                  <TokenListPane
                    query={query}
                    editor={editor}
                    listActions={listActions}
                  />
                ) : (
                  <TokensEmptyState onCreate={createToken} />
                )}
              </section>
            )}
          </div>
        </>
      )}
      {editor.target ? (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          onClose={() => void editor.close()}
          registerFlush={editor.registerFlush}
        />
      ) : null}
      {listActions.confirmDialog}
    </div>
  );
}
