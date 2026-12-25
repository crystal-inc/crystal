import {
  useTokenThemeGroups,
  useTokenThemes,
  useTokensPanelView,
} from '@/features/editor/core/tokens';
import type { TokenEditorController } from '../editor/useTokenEditor';
import { ThemeColumnsTable } from './grid/ThemeColumnsTable';

/** The main Table compares resolved values; set authoring lives in management. */
export function TokensTableView({
  query,
  editor,
}: {
  readonly query: string;
  readonly editor: TokenEditorController;
}) {
  const panelView = useTokensPanelView();
  const groups = useTokenThemeGroups();
  const themes = useTokenThemes();
  const available = [...groups.values()].filter((group) =>
    group.themeIds.some((id) => themes.has(id)),
  );
  const groupId =
    panelView.columns.kind === 'themes'
      ? panelView.columns.groupId
      : (available[0]?.id ?? null);
  // Inset by the header's own 12px so the hairlines span the search field's
  // width and the cell text lands on its placeholder's line.
  return (
    <section
      aria-label='Token table'
      className='flex min-h-0 min-w-0 flex-1 flex-col overflow-auto px-3 pt-2 pb-3'
    >
      <ThemeColumnsTable groupId={groupId} query={query} editor={editor} />
    </section>
  );
}
