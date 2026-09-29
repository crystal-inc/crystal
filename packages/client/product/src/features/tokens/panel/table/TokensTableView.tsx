import type { TokenType } from '@repo/engine/tokens';
import {
  useActiveTokenSet,
  useTokenThemes,
  useTokensPanelView,
} from '@/features/editor/core/tokens';
import type { TokenEditorController } from '../editor/useTokenEditor';
import { ThemeColumnsTable } from './grid/ThemeColumnsTable';
import { TokenTable, type NewRowRequest } from './grid/TokenTable';
import { TableSidebar } from './sidebar/TableSidebar';
import { ThemeMembershipPane } from './themes/ThemeMembershipPane';

interface TokensTableViewProps {
  readonly query: string;
  readonly editor: TokenEditorController;
  readonly newRow: NewRowRequest | null;
  readonly onAddRow: (type: TokenType | null, anchor: DOMRect | null) => void;
  readonly onRowDone: (createdSetId: string | null) => void;
  readonly shownThemeId: string | null;
  readonly onShowTheme: (themeId: string | null) => void;
}

/**
 * The Tokens panel "Table" (spec §6): the Sets-and-Themes column beside one of
 * three right panes — a Theme's Set membership, the Theme-columns table, or the
 * selected Set's table. The right pane scrolls both ways, so a narrow panel
 * scrolls the table horizontally instead of squeezing it.
 */
export function TokensTableView({
  query,
  editor,
  newRow,
  onAddRow,
  onRowDone,
  shownThemeId,
  onShowTheme,
}: TokensTableViewProps) {
  const panelView = useTokensPanelView();
  const { activeSetId } = useActiveTokenSet();
  const themes = useTokenThemes();
  // A Theme deleted elsewhere simply stops being shown.
  const shown =
    shownThemeId !== null && themes.has(shownThemeId) ? shownThemeId : null;

  return (
    <div className='flex min-h-0 flex-1'>
      {panelView.sidebarCollapsed ? null : (
        <TableSidebar
          shownThemeId={shown}
          onShowTheme={onShowTheme}
          onShowSet={() => onShowTheme(null)}
        />
      )}
      <section
        aria-label='Token table'
        className='flex min-h-0 min-w-0 flex-1 flex-col overflow-auto pb-3'
      >
        {shown !== null ? (
          <ThemeMembershipPane
            themeId={shown}
            onClose={() => onShowTheme(null)}
          />
        ) : panelView.columns.kind === 'themes' ? (
          <ThemeColumnsTable
            groupId={panelView.columns.groupId}
            query={query}
            editor={editor}
          />
        ) : (
          <TokenTable
            setId={activeSetId}
            query={query}
            editor={editor}
            newRow={newRow}
            onAddRow={onAddRow}
            onRowDone={onRowDone}
          />
        )}
      </section>
    </div>
  );
}
