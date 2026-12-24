import { useState } from 'react';
import { Settings2 } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useTokenSets,
  useTokensPanelView,
} from '@/features/editor/core/tokens';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { FILE_PANEL_INSET_CLASS } from '@/shared/app-shell/filePanelRows';
import { TokensEmptyState } from './empty/TokensEmptyState';
import { TokenEditorPopover } from './editor/TokenEditorPopover';
import { useTokenEditor } from './editor/useTokenEditor';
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
  const table = panelView.view === 'table';
  const management = panelView.managementOpen;
  const createToken = (anchor: DOMRect, trigger: HTMLElement) =>
    void editor.openCreate({ type: null, prefix: null, anchor, trigger });
  // Settle a live edit before moving away from the view that opened it.
  const navigate = async (next: () => void) => {
    if (!(await editor.close())) return;
    next();
  };

  const themeControls = (
    <ThemeGroupControls
      beforeThemeChange={editor.close}
      onCreateTheme={(groupId) =>
        void navigate(() => panelView.openThemeCreation(groupId))
      }
    />
  );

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
          <div
            className={cn(
              'flex shrink-0 flex-col gap-2',
              FILE_PANEL_INSET_CLASS,
            )}
          >
            <div className='flex items-center justify-between gap-3'>
              {hasTokens ? (
                <TokensViewSwitch
                  view={panelView.view}
                  onViewChange={(view) =>
                    void navigate(() => panelView.setView(view))
                  }
                />
              ) : (
                /* With nothing to switch between, the theme controls take
                   the first row rather than leaving it empty. */
                <div className='min-w-0 flex-1'>{themeControls}</div>
              )}
              <div
                role='group'
                aria-label='Token tools'
                className='flex shrink-0 items-center gap-1'
              >
                <Tooltip label='Manage sets & themes'>
                  <button
                    type='button'
                    aria-label='Manage'
                    onClick={() =>
                      void navigate(() => panelView.openManagement())
                    }
                    className={HEADER_ICON_BUTTON_CLASS_NAME}
                  >
                    <Settings2 aria-hidden='true' size={14} strokeWidth={1.5} />
                  </button>
                </Tooltip>
                <TokensFileActions />
              </div>
            </div>
            {hasTokens ? (
              <>
                <TokenSearchRow
                  query={query}
                  onQueryChange={setQuery}
                  onCreate={createToken}
                />
                {themeControls}
              </>
            ) : null}
            {hasTokens && table ? (
              <TableHeaderRow beforeGroupChange={editor.close} />
            ) : null}
          </div>
          <div className='flex min-h-0 flex-1 flex-col'>
            {hasTokens && table ? (
              <TokensTableView query={query} editor={editor} />
            ) : (
              <section
                aria-label='Tokens'
                className={cn(
                  'flex min-h-0 flex-1 flex-col overflow-y-auto pt-4 pb-3 [scrollbar-width:none]',
                  FILE_PANEL_INSET_CLASS,
                )}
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
