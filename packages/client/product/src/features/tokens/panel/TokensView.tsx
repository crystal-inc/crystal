import { useRef, useState } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useActiveTokenSet,
  useTokenSets,
  useTokensPanelView,
  VALUE_COLUMNS,
} from '@/features/editor/core/tokens';
import { useTokenImportFlow } from '../shared/hooks';
import { TokensEmptyState } from './empty/TokensEmptyState';
import { TokenEditorPopover } from './editor/TokenEditorPopover';
import { useTokenEditor } from './editor/useTokenEditor';
import { AddTokenButton } from './header/AddTokenButton';
import { ThemeGroupControls } from './header/ThemeGroupControls';
import { TokenSearchRow } from './header/TokenSearchRow';
import { TokensViewSwitch } from './header/TokensViewSwitch';
import { TokenListPane } from './list/TokenListPane';
import { useTokenPanelActions } from './list/useTokenPanelActions';
import { TableHeaderRow } from './table/TableHeaderRow';
import { TokensTableView } from './table/TokensTableView';
import type { NewRowRequest } from './table/grid/TokenTable';
import { editsValueInline } from './table/grid/TokenCellEditor';

/**
 * The Tokens panel: "List" (spec §4) or "Table" (spec §6). The shell titlebar
 * above owns the name, the pin and the `⋯` menu (`TokensTitlebarActions`);
 * nothing here repeats them. Themes are managed in the Table: "Set up themes"
 * (and the canvas card's "Edit themes") open it with the Themes area in view.
 */
export function TokensView() {
  const editor = useTokenEditor();
  const listActions = useTokenPanelActions();
  const panelView = useTokensPanelView();
  const { activeSetId, selectSet } = useActiveTokenSet();
  const [query, setQuery] = useState('');
  const [newRow, setNewRow] = useState<NewRowRequest | null>(null);
  const [shownThemeId, setShownThemeId] = useState<string | null>(null);
  const rowKey = useRef(0);
  const tokenSets = useTokenSets();
  const importFlow = useTokenImportFlow();
  const hasTokens = [...tokenSets.values()].some((set) => set.tokens.size > 0);
  const table = panelView.view === 'table';
  const fullHeader = table || hasTokens;

  /** "New token = new row"; a composite type opens the anchored editor. */
  const addRow = (type: TokenType | null, anchor: DOMRect | null) => {
    if (type !== null && !editsValueInline({ type })) {
      // Into the Table's Set, whatever the List's Set filter says.
      void editor.openCreate({
        type,
        prefix: null,
        anchor,
        setId: activeSetId,
      });
      return;
    }
    setShownThemeId(null);
    panelView.setColumns(VALUE_COLUMNS);
    rowKey.current += 1;
    setNewRow({ key: rowKey.current, type });
  };
  const rowDone = (createdSetId: string | null) => {
    setNewRow(null);
    if (createdSetId !== null) selectSet(createdSetId);
  };
  const createInList = (anchor: DOMRect) =>
    void editor.openCreate({ type: null, prefix: null, anchor });

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      {/* List | Table is always there — it is how a document with no Tokens
          reaches the Table, where Sets and Themes are made. The other header
          rows are not: in the List with no Tokens the empty state's own
          "Create first token" is the one way to start, so no header row
          repeats it, and the hairline goes with them. */}
      <div
        className={cn(
          'flex shrink-0 flex-col gap-2 px-3 pt-1 pb-2',
          fullHeader && 'border-b-[0.5px] border-[var(--panel-separator)]',
        )}
      >
        <TokensViewSwitch
          view={panelView.view}
          onViewChange={panelView.setView}
        />
        {fullHeader ? (
          <>
            <ThemeGroupControls onEditThemes={panelView.requestThemes} />
            {table ? (
              <TableHeaderRow
                query={query}
                onQueryChange={setQuery}
                action={
                  <AddTokenButton onCreate={(anchor) => addRow(null, anchor)} />
                }
              />
            ) : (
              <TokenSearchRow
                query={query}
                onQueryChange={setQuery}
                action={<AddTokenButton onCreate={createInList} />}
              />
            )}
          </>
        ) : null}
      </div>
      {table ? (
        <TokensTableView
          query={query}
          editor={editor}
          newRow={newRow}
          onAddRow={addRow}
          onRowDone={rowDone}
          shownThemeId={shownThemeId}
          onShowTheme={setShownThemeId}
        />
      ) : (
        // The list scrolls on its own below the fixed header rows.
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
            <TokensEmptyState
              onCreate={createInList}
              onImport={importFlow.begin}
            />
          )}
        </section>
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
      {importFlow.dialog}
    </div>
  );
}
